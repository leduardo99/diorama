/**
 * The stamp of a project's type check (REND-03): what the cached `npm run typecheck` step writes and what the export reads
 * for its hint. The key is built from content, never from a modification time: every file of the project's `src/`, `sheets/` and
 * `game/`, the files at its root (the style lock the theme imports), what its code imports from elsewhere in the repository, the engine hash (the packages' sources, the render path, the lockfile that pins TypeScript and the type packages, the
 * repository's tsconfig) and the stamp version. A stamp whose key is the current key answers without compiling; any edit makes
 * it stale.
 *
 * This module never imports `typescript`: the export reads the stamp and must not pay to load the compiler for it.
 */

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson, typecheckStampSchema, type TypecheckStamp } from '@diorama/schema';
import { byCodeUnit, canonicalJson, sha256 } from './hashing.js';
import { LAYOUT, type ProjectRef } from './project.js';
import { createClosureReader, walkFiles, type ListDir, type SourceRead } from './render/closure.js';
import { engineHash } from './render/engine-hash.js';
import { nodeSourceReader } from './render/node-store.js';

/** The version of the stamp's format; a change to what the key covers bumps it, so old stamps are stale. */
export const STAMP_VERSION = 1;

/** Where a project keeps the stamp and the compiler's incremental state, under the project folder. */
export const STAMP_FILE = join('.diorama', 'typecheck.json');
export const BUILD_INFO_FILE = join('.diorama', 'typecheck.tsbuildinfo');

/** The packages' manifests: they decide how `@diorama/*` imports resolve, and are not part of the engine hash. */
async function packageManifests(list: ListDir): Promise<string[]> {
  const files = ['package.json'];
  for (const entry of await list('packages')) if (entry.endsWith('/')) files.push(`packages/${entry.slice(0, -1)}/package.json`);
  return files;
}

/**
 * The key of a project's type check: sha256 of the content of everything the check reads from the project and the repository.
 * `source` is the reader the export already holds for the render cache, so the engine hash is computed once per run.
 */
export async function typecheckKeyOf(project: ProjectRef, source: { read: SourceRead; list: ListDir } = nodeSourceReader(process.cwd())): Promise<string> {
  const { read, list } = source;
  const files = new Set<string>(await packageManifests(list));
  for (const place of [LAYOUT.src, LAYOUT.sheets, LAYOUT.game]) for (const file of await walkFiles(list, `${project.rel}/${place}`)) files.add(file);
  // The files at the project root: the style lock the theme reads as JSON, the config, and any other file the code can import.
  for (const entry of await list(project.rel)) if (!entry.endsWith('/')) files.add(`${project.rel}/${entry}`);
  // What the project's code reaches outside those folders (a file elsewhere in the repository it imports); the engine's own files are in the engine hash.
  const closure = createClosureReader(read, list, project.rel);
  const code = [...files].filter((file) => file.startsWith(`${project.rel}/`) && /\.[cm]?[jt]sx?$/.test(file));
  for (const entry of code) for (const [file] of (await closure(entry)).files) if (!file.startsWith('packages/')) files.add(file);
  const pairs = await Promise.all([...files].sort(byCodeUnit).map(async (file): Promise<[string, string | null]> => {
    const bytes = await read(file);
    return [file, bytes ? sha256(bytes) : null];
  }));
  return sha256(canonicalJson({ version: STAMP_VERSION, project: project.rel, engine: await engineHash(read, list), files: pairs }));
}

/** The stamp of a project, or null when there is none or it is not a valid stamp (a hand-edited or corrupt one counts as missing). */
export async function readTypecheckStamp(project: ProjectRef): Promise<TypecheckStamp | null> {
  let text: string;
  try {
    text = await readFile(join(project.dir, STAMP_FILE), 'utf8');
  } catch {
    return null;
  }
  const parsed = parseJson(text, typecheckStampSchema, STAMP_FILE);
  return parsed.ok ? parsed.value : null;
}

let writes = 0;

/** Writes the stamp through a temporary file and a rename, so a reader never sees half of it. */
export async function writeTypecheckStamp(project: ProjectRef, stamp: TypecheckStamp): Promise<void> {
  const file = join(project.dir, STAMP_FILE);
  await mkdir(join(project.dir, '.diorama'), { recursive: true });
  const temporary = `${file}.${process.pid}-${writes++}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(stamp, null, 2)}\n`);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** What the stamp says about the project's sources as they are now: `clean`, `failed` (with the errors) or `unchecked` (no stamp, or one for other sources). */
export async function typecheckStateOf(project: ProjectRef, source?: { read: SourceRead; list: ListDir }): Promise<{ state: 'clean' | 'failed' | 'unchecked'; errors: string[] }> {
  const stamp = await readTypecheckStamp(project);
  if (!stamp) return { state: 'unchecked', errors: [] };
  if (stamp.key !== await typecheckKeyOf(project, source)) return { state: 'unchecked', errors: [] };
  return stamp.ok ? { state: 'clean', errors: [] } : { state: 'failed', errors: stamp.errors };
}
