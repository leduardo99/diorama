/**
 * The hash of a style lock (D-38): the sha256 of its canonical JSON, so the order of the keys of the file does not change it and
 * the order inside a ramp does. A Chromium sheet's read-set is the single entry `'*'` holding this hash (coarse: a sheet re-renders
 * when anything in the lock changes); pixel sheets read exact tokens (plan 02-08).
 *
 * No disk access here, so the local server may use it: the callers read the file and hand over its value.
 */

import { canonicalJson, sha256 } from '../hashing.js';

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
