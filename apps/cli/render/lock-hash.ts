/**
 * The hash of a style lock (D-38): the sha256 of its canonical JSON, so the order of the keys of the file does not change it and
 * the order inside a ramp does. A Chromium sheet's read-set is the single entry `'*'` holding this hash (coarse: a sheet re-renders
 * when anything in the lock changes); pixel sheets read exact tokens (plan 02-08).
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

/**
 * The read-set every Chromium sheet of a project carries, read now: `{ '*': <hash of the lock> }` when the project has a style
 * lock, `{}` when it has none. The cache compares it with the one stored under a sheet's key, so editing any token of the lock
 * re-renders the project's sheets (D-38, coarse) while a project whose lock did not change keeps its hits. A lock that is there
 * and cannot be read throws: a read-set of `{}` would match every stored entry, and a stale hit is the one thing the cache must not do.
 * The disk is the injected `read` and `list`, so the local server may use this through its workspace.
 */
export function createLockReads(read: SourceRead, list: ListDir, projectDir: string): () => Promise<Record<string, string>> {
  const path = posix.join(projectDir, STYLE_LOCK);
  return async (): Promise<Record<string, string>> => {
    const bytes = await read(path);
    if (bytes) return { [WHOLE_LOCK]: lockHashOfText(decoder.decode(bytes)) };
    if ((await list(projectDir)).includes(STYLE_LOCK)) throw new Error(`style lock: ${path} is there and cannot be read, so no sheet can be told from the cache apart from a stale one`);
    return {};
  };
}
