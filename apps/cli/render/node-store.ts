/**
 * The node implementations of the disk access the render cache modules take as injected functions: the cache folder of a
 * project (`CacheStore`, apps/cli/render/cache.ts) and the repository's sources (`SourceRead` and `ListDir`,
 * apps/cli/render/closure.ts). This is the only render module besides the pipeline's writer that touches the file system, and the
 * local server never imports it: the server reaches the same folders through its workspace (apps/server/src/workspace.ts).
 */

import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { byCodeUnit } from '../hashing.js';
import type { CacheStore } from './cache.js';
import type { ListDir, SourceRead } from './closure.js';

/** Where a project keeps its cache, from the project folder. */
export const CACHE_DIR = join('.diorama', 'cache');

let writes = 0;

/** `<project>/.diorama/cache/` as a store. A path that leaves the folder is a bug, and throws. */
export function nodeCacheStore(projectDir: string): CacheStore {
  const root = resolve(projectDir, CACHE_DIR);
  const at = (rel: string) => {
    const full = resolve(root, rel);
    if (full !== root && !full.startsWith(root + sep)) throw new Error(`render cache: "${rel}" is outside the cache folder`);
    return full;
  };
  return {
    async read(rel) {
      try {
        return await readFile(at(rel));
      } catch {
        return null;
      }
    },
    async write(rel, data) {
      const file = at(rel);
      await mkdir(dirname(file), { recursive: true });
      // A temporary file and a rename: a reader, or another process writing the same name, never sees half a file.
      const temporary = `${file}.${process.pid}-${writes++}.tmp`;
      try {
        await writeFile(temporary, data);
        await rename(temporary, file);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    async list(dir) {
      let names: string[];
      try {
        names = (await readdir(at(dir), { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name);
      } catch {
        return [];
      }
      const files = await Promise.all(names.sort(byCodeUnit).map(async (name) => {
        try {
          return { name, bytes: (await stat(join(at(dir), name))).size };
        } catch {
          return null;
        }
      }));
      return files.filter((file) => file !== null);
    },
    async remove(rel) {
      await rm(at(rel), { force: true });
    },
  };
}

/** Reads and lists the repository's files by path from `repoRoot`; a file that cannot be read is absent. */
export function nodeSourceReader(repoRoot: string): { read: SourceRead; list: ListDir } {
  const root = resolve(repoRoot);
  return {
    async read(rel) {
      try {
        return await readFile(resolve(root, rel));
      } catch {
        return null;
      }
    },
    async list(dir) {
      try {
        const entries = await readdir(resolve(root, dir), { withFileTypes: true });
        return entries.filter((entry) => entry.isFile() || entry.isDirectory()).map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)).sort(byCodeUnit);
      } catch {
        return [];
      }
    },
  };
}
