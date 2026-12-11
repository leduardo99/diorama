/**
 * What a sheet is made of, by content (REND-02, D-32): the sheet file and every local file it reaches through its
 * imports, each with the sha256 of its bytes. The render cache's key is built on it, so an edit to any file the sheet
 * reaches is a miss and an edit to a file it does not reach is a hit. It reads no clock and no modification time.
 *
 * Nothing here touches the disk: the reads and the folder listings are injected (`SourceRead`, `ListDir`), because the
 * local server may only reach the disk through its workspace (apps/server/src/workspace.ts). The node implementations
 * are in apps/cli/render/node-store.ts.
 *
 * The scanner is the one of the stale badge (`importsOf` and `resolveImport` in apps/cli/imports.ts, re-exported by apps/cli/sources.ts), plus two things
 * a stale hit would otherwise hide: `.json` files are followed, and a file that reaches code the scanner cannot see (a
 * dynamic `import()`, `import.meta.glob`, `new URL(..., import.meta.url)`) makes the closure the whole `src/` of the
 * project instead, which is conservative and still correct. `style.lock.json` is never part of it: the lock reaches a sheet
 * through the read-set of the cache entry (D-38).
 */

import { posix } from 'node:path';
import { byCodeUnit, sha256 } from '../hashing.js';
import { importCandidates, importsOf, resolveImport } from '../imports.js';

/** The bytes of a file by path from the repository root, or null when it does not exist. */
export type SourceRead = (rel: string) => Promise<Uint8Array | null>;

/** The entries of a folder by path from the repository root: names, with a trailing `/` on a folder. Empty when it does not exist. */
export type ListDir = (dir: string) => Promise<string[]>;

/** A sheet's closure: the files it reaches with their content hashes, sorted by path. */
export interface Closure {
  files: [string, string][];
  /** True when a file used a form the scanner cannot follow, so `src/` of the project is part of `files`. */
  fallback: boolean;
}

/** The name of the style lock at a project's root; it is read through the cache entry's read-set, never hashed into a key. */
export const STYLE_LOCK = 'style.lock.json';

/** Code the scanner cannot follow: a dynamic `import(...)`, a glob import, a URL relative to the module. */
const DYNAMIC = /\bimport\s*\(|\bimport\.meta\.glob|new\s+URL\s*\([^)]*import\.meta\.url/;
const CODE = /\.[cm]?[jt]sx?$/;
const decoder = new TextDecoder();

/** Every file under `dir`, recursively, as paths from the repository root, sorted by code unit. Hidden folders and `node_modules` are skipped. */
export async function walkFiles(list: ListDir, dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (at: string): Promise<void> => {
    for (const name of await list(at)) {
      if (name.endsWith('/')) {
        const folder = name.slice(0, -1);
        if (folder === 'node_modules' || folder.startsWith('.')) continue;
        await walk(`${at}/${folder}`);
      } else out.push(`${at}/${name}`);
    }
  };
  await walk(dir);
  return out.sort(byCodeUnit);
}

interface Node {
  sha: string;
  /** Where its local imports land, as paths from the repository root. */
  imports: string[];
  dynamic: boolean;
}

/**
 * A reader of closures for one pass over many sheets (an export, an inspect): every file is read and hashed once,
 * however many sheets reach it. The memory is the pass's, so a new pass sees the files as they are then.
 */
export function createClosureReader(read: SourceRead, list: ListDir, projectDir: string): (entry: string) => Promise<Closure> {
  const reads = new Map<string, Promise<Uint8Array | null>>();
  const bytesOf = (path: string) => {
    let pending = reads.get(path);
    if (!pending) {
      pending = read(path);
      reads.set(path, pending);
    }
    return pending;
  };
  const lock = posix.join(projectDir, STYLE_LOCK);

  const nodes = new Map<string, Promise<Node | null>>();
  const load = (path: string): Promise<Node | null> => {
    let node = nodes.get(path);
    if (!node) {
      node = (async () => {
        const bytes = await bytesOf(path);
        if (!bytes) return null;
        if (!CODE.test(path)) return { sha: sha256(bytes), imports: [], dynamic: false };
        const code = decoder.decode(bytes);
        const imports: string[] = [];
        for (const spec of importsOf(code)) {
          if (!spec.startsWith('.')) continue;
          const dir = posix.dirname(path);
          const known = new Set<string>();
          for (const candidate of importCandidates(posix.join(dir, spec))) if (await exists(candidate)) known.add(candidate);
          let target = resolveImport(path, spec, (candidate) => known.has(candidate));
          // A specifier no code or JSON file answers (`./x.css?inline`, `./data.txt`) is followed as the file it names.
          if (!target) {
            const named = posix.join(dir, spec.replace(/[?#].*$/, ''));
            if (await exists(named)) target = named;
          }
          if (target && target !== lock) imports.push(target);
        }
        return { sha: sha256(bytes), imports, dynamic: DYNAMIC.test(code) };
      })();
      nodes.set(path, node);
    }
    return node;
  };
  const exists = async (path: string) => (await bytesOf(path)) !== null;

  let source: Promise<[string, string][]> | undefined;
  /** All of the project's `src/`, hashed: what a sheet that reaches code by a dynamic form depends on. */
  const wholeSource = () => (source ??= walkFiles(list, posix.join(projectDir, 'src')).then((files) => Promise.all(files.map(async (file) => [file, (await load(file))?.sha ?? ''] as [string, string]))));

  return async (entry) => {
    const found = new Map<string, string>();
    let fallback = false;
    const seen = new Set<string>();
    const pending = [entry];
    for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
      if (seen.has(path)) continue;
      seen.add(path);
      const node = await load(path);
      if (!node) continue;
      found.set(path, node.sha);
      if (node.dynamic) fallback = true;
      pending.push(...node.imports);
    }
    if (fallback) for (const [file, sha] of await wholeSource()) found.set(file, sha);
    return { files: [...found].sort((a, b) => byCodeUnit(a[0], b[0])), fallback };
  };
}

/** The closure of one sheet (`entry`, a path from the repository root) in a project: `createClosureReader` for a single use. */
export function closureOf(entry: string, read: SourceRead, list: ListDir, projectDir: string): Promise<Closure> {
  return createClosureReader(read, list, projectDir)(entry);
}
