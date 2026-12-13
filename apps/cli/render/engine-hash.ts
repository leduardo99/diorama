/**
 * The engine half of a render cache key (REND-02, D-32): a hash of the content of everything that draws or encodes a
 * sheet and is not in a sheet's own closure. The engine packages are TypeScript source at a fixed version number, so the
 * version says nothing; the content does. It covers `src/` of every package under `packages/`, the render path (`apps/cli/render/`, the PNG
 * encoder, the trim, the exporter and its two runner pages), and what changes how they are built or what they draw with
 * (the lockfile for `paper` and `simplex-noise`, the Vite and TypeScript configuration).
 *
 * Disk access is injected, like in apps/cli/render/closure.ts.
 */

import { byCodeUnit, canonicalJson, sha256 } from '../hashing.js';
import { walkFiles, type ListDir, type SourceRead } from './closure.js';

/** The single files of the render path, from the repository root. */
export const ENGINE_FILES = [
  'apps/cli/png.ts',
  'apps/cli/trim.ts',
  'apps/cli/export.ts',
  'apps/cli/runner.html',
  'apps/cli/sheet-runner.html',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
] as const;

/** The folders hashed whole: every package's `src/` (found under `packages/`) and the render path. */
const ENGINE_FOLDERS = ['apps/cli/render'] as const;

/** Whether a file, by path from the repository root, is one the engine hash covers: a change to it changes every key. */
export function isEngineFile(rel: string): boolean {
  return (ENGINE_FILES as readonly string[]).includes(rel) || /^packages\/[^/]+\/src\//.test(rel) || ENGINE_FOLDERS.some((folder) => rel.startsWith(`${folder}/`));
}

const memo = new WeakMap<SourceRead, Promise<string>>();

/** The engine hash: sha256 of the sorted `[path, sha256]` pairs. Computed once per `read` (that is, once per process). */
export function engineHash(read: SourceRead, list: ListDir): Promise<string> {
  let hash = memo.get(read);
  if (!hash) {
    hash = (async () => {
      const files = new Set<string>(ENGINE_FILES);
      for (const entry of await list('packages')) {
        if (entry.endsWith('/')) for (const file of await walkFiles(list, `packages/${entry.slice(0, -1)}/src`)) files.add(file);
      }
      for (const folder of ENGINE_FOLDERS) for (const file of await walkFiles(list, folder)) files.add(file);
      const pairs = await Promise.all([...files].sort(byCodeUnit).map(async (file): Promise<[string, string | null]> => {
        const bytes = await read(file);
        return [file, bytes ? sha256(bytes) : null];
      }));
      return sha256(canonicalJson(pairs));
    })();
    memo.set(read, hash);
  }
  return hash;
}
