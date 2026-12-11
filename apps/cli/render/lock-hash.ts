/**
 * The hash of a style lock (D-38): the sha256 of its canonical JSON, so the order of the keys of the file does not change it and
 * the order inside a ramp does. A Chromium sheet's read-set is the single entry `'*'` holding this hash (coarse: a sheet re-renders
 * when anything in the lock changes); a pixel sheet's read-set is exact: the tokens and fields it read, each with its value
 * (`lockValueAt`, the one resolver every reader of a read-set uses).
 *
 * The hash an atlas carries (`meta.lockHash`, D-38) is not the lock's: it is `lockHashOfStamp`, the hash of the lock's version
 * and of the read-set the sheet was drawn with, so it changes only when something the sheet read changes.
 *
 * No disk access here, so the local server may use it: the callers read the file and hand over its value.
 */

import { posix } from 'node:path';
import { byCodeUnit, canonicalJson, sha256 } from '../hashing.js';
import { STYLE_LOCK, type ListDir, type SourceRead } from './closure.js';

/** The read-set key that stands for the whole lock. */
export const WHOLE_LOCK = '*';

/** The hash of a lock given as the value read from `style.lock.json`. */
export function lockHashOf(lock: unknown): string {
  return sha256(canonicalJson(lock));
}

/** The hash of a lock given as its text; text that is not JSON hashes as it is, so a broken lock still changes the key. */
export function lockHashOfText(text: string): string {
  try {
    return lockHashOf(JSON.parse(text));
  } catch {
    return sha256(`not-json:${text}`);
  }
}

const decoder = new TextDecoder();

/** What a render reads of the style lock: the lock's format version, the coarse read-set (`'*'` for the whole lock) and the lock itself. */
export interface LockStamp {
  version: number;
  reads: Record<string, string>;
  /** The lock as parsed from its text (undefined when the text is not JSON): what `lockValueAt` answers exact reads from. */
  lock?: unknown;
}

/** What `lockValueAt` answers for a field or token the lock does not have: it never equals the value of one it has. */
export const ABSENT = '\u0000absent';

/** The first segment of the read-set paths that name a field of the lock; a path under any other root is not a path of the lock. */
const ROOTS = new Set(['version', 'direction', 'palette', 'pixel', 'outline', 'light', 'camera', 'scale', 'facings', 'overrides']);

const TOKENS = 'palette.tokens';
const ORDER = 'palette.order:';

/** The read-set path that says "the lock order of these tokens": `palette.order:` and the names as a JSON list, sorted by code unit. */
export function orderPath(tokens: readonly string[]): string {
  return `${ORDER}${JSON.stringify([...tokens].sort(byCodeUnit))}`;
}

/**
 * What a read-set path says in a style lock (D-38, LOCK-03): the one resolver `renderSheet` and every other cache reader use, with
 * no disk access. The value is a string so it can sit in a read-set:
 *
 *   `*`                       the hash of the whole lock (`lockHashOf`)
 *   `palette.tokens.<name>`   the token's color (the name may hold dots: `skin.2`)
 *   `palette.tokens`          every token with its color, in lock order (a drawing that reads the whole palette)
 *   `palette.order:<names>`   which of those tokens come first in the lock, as `orderPath` writes it (the PNG lists colors in that order)
 *   `pixel.size`, `outline`, `outline.mode`, `light`, `facings`, `version`, ...  the field: a string as it is, anything else as canonical JSON
 *
 * A path the lock does not have gives `ABSENT`, so a field that appears or goes away is a change. A path that is not a path of the
 * lock (an unknown root, an empty segment) gives undefined, which never equals a recorded value: the entry is stale, never wrongly current.
 */
export function lockValueAt(lock: unknown, path: string): string | undefined {
  if (path === WHOLE_LOCK) return lock === undefined ? undefined : lockHashOf(lock);
  if (typeof lock !== 'object' || lock === null || Array.isArray(lock)) return undefined;
  const root = lock as Record<string, unknown>;
  const tokens = (): Record<string, unknown> | undefined => {
    const palette = root.palette;
    const found = typeof palette === 'object' && palette !== null ? (palette as Record<string, unknown>).tokens : undefined;
    return typeof found === 'object' && found !== null && !Array.isArray(found) ? (found as Record<string, unknown>) : undefined;
  };
  if (path === TOKENS) {
    const all = tokens();
    return all ? JSON.stringify(Object.entries(all)) : ABSENT;
  }
  if (path.startsWith(`${TOKENS}.`)) {
    const name = path.slice(TOKENS.length + 1);
    const all = tokens();
    return all && Object.hasOwn(all, name) ? String(all[name]) : ABSENT;
  }
  if (path.startsWith(ORDER)) {
    let wanted: unknown;
    try {
      wanted = JSON.parse(path.slice(ORDER.length));
    } catch {
      return undefined;
    }
    if (!Array.isArray(wanted) || wanted.some((name) => typeof name !== 'string')) return undefined;
    const all = tokens();
    return JSON.stringify(Object.keys(all ?? {}).filter((name) => wanted.includes(name)));
  }
  const segments = path.split('.');
  if (!ROOTS.has(segments[0]) || segments.some((segment) => segment === '')) return undefined;
  let at: unknown = root;
  for (const segment of segments) {
    if (typeof at !== 'object' || at === null || Array.isArray(at) || !Object.hasOwn(at, segment)) return ABSENT;
    at = (at as Record<string, unknown>)[segment];
  }
  if (at === undefined) return ABSENT;
  return typeof at === 'string' ? at : canonicalJson(at);
}

/** The value of a read-set path in what the lock says now, for `RenderCache.get`: `lockValueAt` over the stamp's lock; a lock whose text is not JSON answers only `'*'`. */
export function readValueOf(stamp: LockStamp | null): (path: string) => string | undefined {
  return (path) => {
    if (!stamp) return undefined;
    return lockValueAt(stamp.lock, path) ?? (path === WHOLE_LOCK ? stamp.reads[WHOLE_LOCK] : undefined);
  };
}

/** The source of a project's stamp, read now: null for a project with no lock. */
export type LockSource = () => Promise<LockStamp | null>;

/** The hash an atlas carries as `meta.lockHash` (D-38): sha256 of the canonical JSON of `{ version, reads }`. The order of the keys does not matter. */
export function lockHashOfStamp(stamp: LockStamp): string {
  return sha256(canonicalJson({ version: stamp.version, reads: stamp.reads }));
}

/**
 * The stamp every Chromium sheet of a project carries, read now: the lock's `version` and `{ '*': <hash of the lock> }` (coarse: a
 * sheet re-renders when anything in the lock changes, D-38), or null when the project has no lock. A lock that is not JSON or
 * has no version still stamps, with version 0 and the hash of its text, so the key and the atlas still move. A lock that is there
 * and cannot be read throws: a read-set of `{}` would match every stored entry, and a stale hit is the one thing the cache must not
 * do. The disk is the injected `read` and `list`, so the local server may use this through its workspace.
 */
export function createLockStamp(read: SourceRead, list: ListDir, projectDir: string): LockSource {
  const path = posix.join(projectDir, STYLE_LOCK);
  return async (): Promise<LockStamp | null> => {
    const bytes = await read(path);
    if (bytes) {
      const text = decoder.decode(bytes);
      return { version: versionOf(text), reads: { [WHOLE_LOCK]: lockHashOfText(text) }, lock: parsedOf(text) };
    }
    if ((await list(projectDir)).includes(STYLE_LOCK)) throw new Error(`style lock: ${path} is there and cannot be read, so no sheet can be told from the cache apart from a stale one`);
    return null;
  };
}

function parsedOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function versionOf(text: string): number {
  try {
    const version = (JSON.parse(text) as { version?: unknown } | null)?.version;
    return typeof version === 'number' ? version : 0;
  } catch {
    return 0;
  }
}

/** Just the read-set of `createLockStamp`: `{ '*': <hash> }` for a project with a lock, `{}` without one. */
export function createLockReads(read: SourceRead, list: ListDir, projectDir: string): () => Promise<Record<string, string>> {
  const source = createLockStamp(read, list, projectDir);
  return async () => (await source())?.reads ?? {};
}
