/**
 * The hash of a style lock (D-38): the sha256 of its canonical JSON, so the order of the keys of the file does not change it and
 * the order inside a ramp does. A Chromium sheet's read-set is the single entry `'*'` holding this hash (coarse: a sheet re-renders
 * when anything in the lock changes); pixel sheets read exact tokens (plan 02-08).
 *
 * The hash an atlas carries (`meta.lockHash`, D-38) is not the lock's: it is `lockHashOfStamp`, the hash of the lock's version
 * and of the read-set the sheet was drawn with, so it changes only when something the sheet read changes.
 *
 * No disk access here, so the local server may use it: the callers read the file and hand over its value.
 */

import { posix } from 'node:path';
import { canonicalJson, sha256 } from '../hashing.js';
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

/** What a render reads of the style lock: the lock's format version and the read-set (`'*'` for the whole lock, exact tokens and fields later). */
export interface LockStamp {
  version: number;
  reads: Record<string, string>;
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
      return { version: versionOf(text), reads: { [WHOLE_LOCK]: lockHashOfText(text) } };
    }
    if ((await list(projectDir)).includes(STYLE_LOCK)) throw new Error(`style lock: ${path} is there and cannot be read, so no sheet can be told from the cache apart from a stale one`);
    return null;
  };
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
