/**
 * The hashing helpers the exports manifest (apps/cli/sheet-hash.ts) and the render cache (apps/cli/render/key.ts) share:
 * sha256 over bytes or text, the code-unit order, and canonical JSON. They live apart from sheet-hash.ts because that file
 * reads the disk, and the cache modules may not (they take their disk access as injected functions, so the local server
 * can use them through its workspace).
 */

import { createHash } from 'node:crypto';

/** sha256 hex of the parts, in order. */
export const sha256 = (...parts: (string | Uint8Array)[]): string => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};

/** Code-unit order, the order `Array.prototype.sort` uses for strings; never locale-dependent. */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** JSON with object keys sorted recursively, array order kept, no whitespace and `-0` written as `0`. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(object).sort(byCodeUnit)) {
      if (object[key] === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(object[key])}`);
    }
    return `{${parts.join(',')}}`;
  }
  if (typeof value === 'number' && Object.is(value, -0)) return '0';
  return JSON.stringify(value) ?? 'null';
}
