/**
 * The render cache of a project (REND-02, D-32), in `<project>/.diorama/cache/`:
 *
 *   index/<key>.json   the entries rendered under one level-1 key (apps/cli/render/key.ts), each with its read-set
 *   blob/<sha256>      the stored images and atlases, named by the sha256 of their bytes
 *   state.json         the recency counter that orders eviction
 *
 * A lookup is two-level (D-38): the key finds the entries, and a hit needs every read of the entry to equal the value
 * `readValue` gives now, so editing one token of the style lock misses only the sheets that read it. Recency is a counter in
 * `state.json`, never a clock, and eviction removes the least recently used entries first, ties broken by key in code-unit
 * order, so two runs evict the same entries. A blob whose bytes no longer match its name is a miss, and is deleted.
 *
 * The viewer's server and a CLI export may use one folder at the same time: every write goes to a temporary file that is
 * renamed (the store's job), and content addressing makes a lost race harmless: the worst case is a render done twice.
 *
 * Disk access is the injected `CacheStore`, paths relative to the cache folder; the node implementation is in
 * apps/cli/render/node-store.ts, so the server can use this through its workspace.
 */

import { cacheIndexSchema, cacheStateSchema, parseJson, type CacheEntry } from '@diorama/schema';
import { byCodeUnit, canonicalJson, sha256 } from '../hashing.js';

/** The default size cap of a project's cache, in bytes (the stored images and atlases). */
export const CACHE_CAP_BYTES = 512 * 1024 * 1024;

/** The most entries one key keeps (different read-sets of the same sheet); the least recently used go first. */
const ENTRIES_PER_KEY = 16;

/** The cache folder as a store: every path is relative to `<project>/.diorama/cache/`. */
export interface CacheStore {
  /** The bytes of a file, or null when it does not exist. */
  read(rel: string): Promise<Uint8Array | null>;
  /** Writes a file through a temporary file and a rename, creating folders. */
  write(rel: string, data: Uint8Array | string): Promise<void>;
  /** The files of a folder with their sizes; empty when it does not exist. Files still being written (`*.tmp`) are listed too. */
  list(dir: string): Promise<{ name: string; bytes: number }[]>;
  /** Removes a file; nothing happens when it does not exist. */
  remove(rel: string): Promise<void>;
}

/** What the cache stores for a render: the pieces of a `RenderedSheet` that are not derived (apps/cli/render/render-sheet.ts). */
export interface StoredSheet {
  /** The read-set: what the render read of the style lock, by name; `{}` when it read none. */
  reads: Record<string, string>;
  format: 'png' | 'jpeg';
  pages: Uint8Array[];
  /** The maps of a sheet that carries them (atlas contract 3), each with one image per page; stored as blobs after the pages and read back apart from them. */
  maps?: { normal?: Uint8Array[]; emissive?: Uint8Array[] };
  /** The atlas JSON text exactly as it will be parsed back, or null for a sheet without one. */
  atlas: string | null;
  pagesOwned: boolean;
  label: string;
  frames?: number;
  trim?: { before: number; after: number };
}

/**
 * An entry's blobs as the sheet's pages and maps: the pages of a sheet with maps are followed by the normal map's pages and then the emissive map's, and `maps` counts each.
 * Kept in the one list so every rule about blobs (references, eviction, a hash that fails) holds for the maps without a case of its own.
 */
function splitPages(entry: CacheEntry, stored: Map<string, Uint8Array>): Pick<StoredSheet, 'pages' | 'maps'> {
  const all = entry.pages.map((name) => stored.get(name)!);
  const normal = entry.maps?.normal ?? 0;
  const emissive = entry.maps?.emissive ?? 0;
  const count = all.length - normal - emissive;
  return {
    pages: all.slice(0, count),
    ...(entry.maps ? { maps: { ...(entry.maps.normal !== undefined ? { normal: all.slice(count, count + normal) } : {}), ...(entry.maps.emissive !== undefined ? { emissive: all.slice(count + normal) } : {}) } } : {}),
  };
}

/** The current value of a read of the style lock (`undefined` when it is not there). */
export type ReadValue = (path: string) => string | undefined;

export interface CacheInfo {
  entries: number;
  bytes: number;
  capBytes: number;
}

export interface RenderCache {
  /** The sheet stored under `key` whose read-set still holds, or null. A stored blob that fails its hash is deleted. */
  get(key: string, readValue: ReadValue): Promise<StoredSheet | null>;
  /** Stores a render under `key`, then evicts the least recently used entries while the cache is over its cap. */
  put(key: string, sheet: StoredSheet): Promise<void>;
  /** Removes every entry and blob. */
  clear(): Promise<void>;
  info(): Promise<CacheInfo>;
  /** How many lookups this cache served and missed since it was created. */
  readonly stats: { hits: number; misses: number };
}

const KEY = /^[0-9a-f]{64}$/;
/** The suffix of a file a store is still writing; a store's `list` shows it only to `clear`, so no pass counts or removes another's. */
const TEMPORARY = /\.tmp$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const sameReads = (a: Record<string, string>, b: Record<string, string>) => canonicalJson(a) === canonicalJson(b);

export function createRenderCache(store: CacheStore, options: { capBytes?: number } = {}): RenderCache {
  const capBytes = options.capBytes ?? CACHE_CAP_BYTES;
  const stats = { hits: 0, misses: 0 };

  /** Changes of the index and the counter go one after another inside this process (lanes share one cache). */
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job, job);
    queue = run.catch(() => {});
    return run;
  };

  /** The finished files of a folder. */
  const filesOf = async (dir: string) => (await store.list(dir)).filter((file) => !TEMPORARY.test(file.name));

  const indexPath = (key: string) => {
    if (!KEY.test(key)) throw new Error(`render cache: "${key}" is not a key (64 hex characters)`);
    return `index/${key}.json`;
  };

  /** The entries of an index file; an index that is missing or does not fit the schema is no entries (a miss). */
  const readIndex = async (rel: string): Promise<CacheEntry[]> => {
    const bytes = await store.read(rel);
    if (!bytes) return [];
    const parsed = parseJson(decoder.decode(bytes), cacheIndexSchema, rel);
    return parsed.ok ? parsed.value : [];
  };

  const writeIndex = async (rel: string, entries: CacheEntry[]) => {
    if (entries.length === 0) await store.remove(rel);
    else await store.write(rel, JSON.stringify(entries));
  };

  const readTick = async (): Promise<number> => {
    const bytes = await store.read('state.json');
    const parsed = bytes ? parseJson(decoder.decode(bytes), cacheStateSchema, 'state.json') : undefined;
    if (parsed?.ok) return parsed.value.tick;
    // No counter (a first run, or one that was lost): start after the newest entry, so the entries that exist are not all "older" than the next.
    let newest = 0;
    for (const file of await filesOf('index')) for (const entry of await readIndex(`index/${file.name}`)) newest = Math.max(newest, entry.used);
    return newest;
  };

  /** The next value of the recency counter, stored. */
  const nextTick = async (): Promise<number> => {
    const tick = (await readTick()) + 1;
    await store.write('state.json', JSON.stringify({ version: 1, tick }));
    return tick;
  };

  /** Sizes of the stored blobs, listed once and kept up to date by this cache's own writes and removals. */
  let blobs: Map<string, number> | undefined;
  const knownBlobs = async () => (blobs ??= new Map((await filesOf('blob')).map((file) => [file.name, file.bytes])));

  const removeEntry = (entries: CacheEntry[], reads: Record<string, string>) => entries.filter((entry) => !sameReads(entry.reads, reads));

  /** Evicts, least recently used first, until the blobs fit the cap; the newest entry stays even when it alone is over. */
  const evict = async () => {
    const sizes = new Map((await filesOf('blob')).map((file) => [file.name, file.bytes] as const));
    const files = (await filesOf('index')).map((file) => file.name).sort(byCodeUnit);
    const indexes = new Map<string, CacheEntry[]>();
    const all: { key: string; entry: CacheEntry }[] = [];
    for (const name of files) {
      const entries = await readIndex(`index/${name}`);
      if (entries.length === 0) {
        await store.remove(`index/${name}`);
        continue;
      }
      indexes.set(name, entries);
      for (const entry of entries) all.push({ key: name, entry });
    }
    const references = new Map<string, number>();
    const hold = (entry: CacheEntry, by: number) => {
      for (const blob of [...entry.pages, ...(entry.atlas ? [entry.atlas] : [])]) references.set(blob, (references.get(blob) ?? 0) + by);
    };
    for (const { entry } of all) hold(entry, 1);

    let total = 0;
    for (const [name, bytes] of sizes) {
      if ((references.get(name) ?? 0) > 0) total += bytes;
      else {
        await store.remove(`blob/${name}`);
        sizes.delete(name);
      }
    }
    const order = all.sort((a, b) => a.entry.used - b.entry.used || byCodeUnit(a.key, b.key) || byCodeUnit(canonicalJson(a.entry.reads), canonicalJson(b.entry.reads)));
    const touched = new Set<string>();
    while (total > capBytes && order.length > 1) {
      const { key, entry } = order.shift()!;
      indexes.set(key, removeEntry(indexes.get(key) ?? [], entry.reads));
      touched.add(key);
      hold(entry, -1);
      for (const blob of [...entry.pages, ...(entry.atlas ? [entry.atlas] : [])]) {
        if ((references.get(blob) ?? 0) > 0 || !sizes.has(blob)) continue;
        total -= sizes.get(blob)!;
        sizes.delete(blob);
        await store.remove(`blob/${blob}`);
      }
    }
    for (const key of touched) await writeIndex(`index/${key}`, indexes.get(key) ?? []);
    blobs = new Map(sizes);
  };

  /** Marks an entry as served now, or drops it when what it names is gone. */
  const touch = (key: string, reads: Record<string, string>, drop: boolean) =>
    exclusive(async () => {
      const rel = indexPath(key);
      const entries = await readIndex(rel);
      const entry = entries.find((candidate) => sameReads(candidate.reads, reads));
      if (!entry) return;
      if (drop) await writeIndex(rel, removeEntry(entries, reads));
      else {
        entry.used = await nextTick();
        await writeIndex(rel, entries);
      }
    });

  return {
    stats,

    async get(key, readValue) {
      const entries = (await readIndex(indexPath(key))).sort((a, b) => b.used - a.used);
      const entry = entries.find((candidate) => Object.entries(candidate.reads).every(([path, value]) => readValue(path) === value));
      if (!entry) {
        stats.misses++;
        return null;
      }
      const stored = new Map<string, Uint8Array>();
      for (const name of new Set([...entry.pages, ...(entry.atlas ? [entry.atlas] : [])])) {
        const bytes = await store.read(`blob/${name}`);
        if (bytes && sha256(bytes) === name) {
          stored.set(name, bytes);
          continue;
        }
        // Missing, or no longer the bytes its name says (a bad write, or a tampered file): never served, deleted, and the render replaces it.
        if (bytes) {
          await store.remove(`blob/${name}`);
          (await knownBlobs()).delete(name);
        }
        await touch(key, entry.reads, true);
        stats.misses++;
        return null;
      }
      await touch(key, entry.reads, false);
      stats.hits++;
      return {
        reads: entry.reads,
        format: entry.format,
        ...splitPages(entry, stored),
        atlas: entry.atlas ? decoder.decode(stored.get(entry.atlas)!) : null,
        pagesOwned: entry.pagesOwned,
        label: entry.label,
        ...(entry.frames !== undefined ? { frames: entry.frames } : {}),
        ...(entry.trim ? { trim: entry.trim } : {}),
      };
    },

    async put(key, sheet) {
      const rel = indexPath(key);
      const written = new Map<string, number>();
      const store1 = async (bytes: Uint8Array) => {
        const name = sha256(bytes);
        if (!written.has(name)) {
          await store.write(`blob/${name}`, bytes);
          written.set(name, bytes.length);
        }
        return name;
      };
      const normalPages = sheet.maps?.normal ?? [];
      const emissivePages = sheet.maps?.emissive ?? [];
      const pages = await Promise.all([...sheet.pages, ...normalPages, ...emissivePages].map(store1));
      const atlas = sheet.atlas === null ? null : await store1(encoder.encode(sheet.atlas));
      await exclusive(async () => {
        const known = await knownBlobs();
        for (const [name, bytes] of written) known.set(name, bytes);
        const used = await nextTick();
        const entry: CacheEntry = {
          reads: sheet.reads,
          format: sheet.format,
          pages,
          ...(sheet.maps ? { maps: { ...(sheet.maps.normal ? { normal: normalPages.length } : {}), ...(sheet.maps.emissive ? { emissive: emissivePages.length } : {}) } } : {}),
          atlas,
          pagesOwned: sheet.pagesOwned,
          label: sheet.label,
          ...(sheet.frames !== undefined ? { frames: sheet.frames } : {}),
          ...(sheet.trim ? { trim: sheet.trim } : {}),
          used,
        };
        const kept = removeEntry(await readIndex(rel), sheet.reads);
        kept.push(entry);
        kept.sort((a, b) => b.used - a.used);
        await writeIndex(rel, kept.slice(0, ENTRIES_PER_KEY));
        let total = 0;
        for (const bytes of known.values()) total += bytes;
        if (total > capBytes) await evict();
      });
    },

    async clear() {
      await exclusive(async () => {
        for (const dir of ['index', 'blob']) for (const file of await store.list(dir)) await store.remove(`${dir}/${file.name}`);
        await store.remove('state.json');
        blobs = new Map();
      });
    },

    async info() {
      let entries = 0;
      for (const file of await filesOf('index')) entries += (await readIndex(`index/${file.name}`)).length;
      let bytes = 0;
      for (const file of await filesOf('blob')) bytes += file.bytes;
      return { entries, bytes, capBytes };
    },
  };
}
