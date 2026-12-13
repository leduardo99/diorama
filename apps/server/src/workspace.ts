/**
 * The one door to the disk for the local API (ARCH-06). Every file the server reads, writes, moves, deletes or watches goes
 * through a `Workspace`: a repository root with a policy, and nothing else in `apps/server/src` imports `node:fs`
 * (`tests/engine/boundary.test.ts` checks it). Two rules hold for every call:
 *
 * - A path is a list of plain names under the root. An absolute path, a `..`, an empty, `.` or backslash segment, a NUL or a
 *   `:` is refused before the disk is touched, and what the path reaches is checked again after symlinks are followed: the
 *   real place must be inside the real root (`workspace.outside`), also for a link that points nowhere. Containment and the
 *   allowlists are judged by path segment, so `projects/foo` never grants `projects/foo-bar`.
 * - Writes (also moves and deletes) must sit under one entry of the write allowlist, both where the path says and where it
 *   really lands, so a link inside a project that leads to `apps/` is no way to write there. Each operation resolves its path
 *   again right before it acts; a link swapped in inside that last step is accepted residual risk on a one-user machine.
 *
 * Routes take ids, not paths: `projectName`, `projectId`, `assetId` and `trashId` turn what a request says into a name that
 * can only be one thing, before any path is built. Their errors are 400s (`workspace.bad-id`, `workspace.bad-path`); a path
 * that gets out through a link or a policy is a 403 (`workspace.outside`, `workspace.not-allowed`).
 */

import { watch as watchFs, realpathSync, lstatSync, type Dirent, type Stats } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parseJson, type ParsedJson, type SchemaIssue } from '@diorama/schema';
import type { z } from 'zod';

export type WorkspaceMode = 'read' | 'write';

/** What went wrong with a path or an id. The first four are the sandbox's own; the last two are what a request asked for and the disk does not have. */
export type WorkspaceCode =
  | 'workspace.outside'
  | 'workspace.not-allowed'
  | 'workspace.bad-id'
  | 'workspace.bad-path'
  | 'workspace.not-found'
  | 'workspace.conflict';

export class WorkspaceError extends Error {
  constructor(
    readonly code: WorkspaceCode,
    message: string,
  ) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

/** A JSON document a request or a file on disk sent that does not fit its schema: the first issue, ready for a 400 `{ code, path, hint }`. */
export class SchemaError extends Error {
  readonly issue: SchemaIssue;
  constructor(issue: SchemaIssue, source: string) {
    super(`${source}: ${issue.hint}`);
    this.name = 'SchemaError';
    this.issue = issue;
  }
}

/**
 * Where an operation may go, as paths relative to the root: `.` is the whole root, a name is that folder and what is under
 * it, and `*` stands for any one name (`projects/*` is every project folder and what is in it, not `projects/` itself).
 */
export interface WorkspacePolicy {
  read: string[];
  write: string[];
}

/** What the API may touch: read the repository, write only inside a project, the trash and its own state folder. */
export const SERVER_POLICY: WorkspacePolicy = { read: ['.'], write: ['projects/*', '.diorama-trash', '.diorama'] };

/** The folder a delete moves its files to, outside every project. */
export const TRASH_DIR = '.diorama-trash';

/** The folder of the API's own state: the token file and the payloads of jobs. */
export const STATE_DIR = '.diorama';

const OS_METADATA = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** The names of the files and folders a request may name: a letter or digit first, then letters, digits, `.`, `_` and `-`. */
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|svg)$/i;

/**
 * The segments of a relative path: plain names only. Refused with `workspace.outside` when the path leaves the root (absolute,
 * or a `..`) and `workspace.bad-path` for any other malformed path (empty, NUL, backslash, drive letter, empty or `.` segment).
 */
export function pathSegments(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw === '') throw new WorkspaceError('workspace.bad-path', 'The path is empty.');
  if (raw.includes('\0') || raw.includes('\\') || raw.includes(':')) throw new WorkspaceError('workspace.bad-path', 'The path has a character a path here cannot have.');
  if (raw.startsWith('/')) throw new WorkspaceError('workspace.outside', 'The path is absolute: paths are relative to the repository.');
  const parts = raw.split('/');
  if (parts.includes('..')) throw new WorkspaceError('workspace.outside', 'The path leaves the repository.');
  if (parts.some((part) => part === '' || part === '.')) throw new WorkspaceError('workspace.bad-path', 'The path has an empty or "." segment.');
  return parts;
}

/** A relative path made only of plain segments, returned as it was given. As an id it is a 400 (`workspace.bad-path`) whatever is wrong with it. */
export function safeSubpath(raw: unknown): string {
  try {
    pathSegments(raw);
  } catch (err) {
    if (err instanceof WorkspaceError && err.code === 'workspace.outside') throw new WorkspaceError('workspace.bad-path', err.message);
    throw err;
  }
  return raw as string;
}

/** The name of a project, by its shape alone: it may name a folder of `projects/`, a trashed project or one yet to be made. */
export function projectName(raw: unknown): string {
  if (typeof raw !== 'string' || !NAME_RE.test(raw) || raw.includes('..')) throw new WorkspaceError('workspace.bad-id', 'Not a project name.');
  return raw;
}

/** A trash entry's id, by its shape: the time it was made (`2026-12-10T15-20-00-000Z`), then `-<n>` on a clash. */
export function trashId(raw: unknown): string {
  if (typeof raw !== 'string' || !NAME_RE.test(raw) || raw.includes('..')) throw new WorkspaceError('workspace.bad-id', 'Not a trash id.');
  return raw;
}

/** A new trash entry's name: the time it was made. The caller adds `-<n>` on a clash. */
export function newTrashId(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export interface AssetId {
  /** The image's path under `assets/`, as given. */
  path: string;
  /** The path without its image extension: the atlas is `<base>.json` and the sheet `<base>.ts`. */
  base: string;
  /** The image extension with its dot. */
  ext: string;
}

/** An exported image by its path under `assets/`: plain names joined by `/`, ending in an image extension. */
export function assetId(raw: unknown): AssetId {
  const path = safeSubpath(raw);
  if (path.split('/').some((part) => !NAME_RE.test(part) || part.includes('..'))) throw new WorkspaceError('workspace.bad-path', 'The path has a name an asset cannot have.');
  const ext = IMAGE_EXT_RE.exec(path)?.[0];
  if (!ext) throw new WorkspaceError('workspace.bad-id', 'Not an exported image.');
  return { path, base: path.slice(0, -ext.length), ext };
}

/**
 * A sheet by its path under `sheets/`: plain names joined by `/`, with or without its `.ts`. Returns the path without the
 * extension (`props/crate`), which is how an export names a sheet; a name a sheet cannot have is a 400.
 */
export function sheetId(raw: unknown): string {
  const path = safeSubpath(raw);
  const base = path.replace(/\.ts$/, '');
  if (base.split('/').some((part) => !NAME_RE.test(part) || part.includes('..'))) throw new WorkspaceError('workspace.bad-path', 'The path has a name a sheet cannot have.');
  return base;
}

type Entry = string[];
const entryOf = (policy: string): Entry => (policy === '.' ? [] : policy.split('/'));
const grants = (entry: Entry, segments: string[]): boolean => segments.length >= entry.length && entry.every((name, i) => name === '*' || name === segments[i]);

/** The workspace: a root and what may be done under it. */
export interface Workspace {
  /** The repository root, as given (resolved), for what must name it: the commands the jobs run get it as their cwd. */
  readonly root: string;
  /** The absolute path of `rel`, after the checks of `mode`. Throws a `WorkspaceError` when `rel` is not allowed. */
  resolve(rel: string, mode: WorkspaceMode): string;
  /** Whether `rel` may be read: false instead of an error, for lists that skip what they may not open. */
  contains(rel: string): boolean;
  readFile(rel: string): Promise<string>;
  /** Reads a JSON file against a schema (`@diorama/schema`): the outcome carries the lines to print, it never throws on bad JSON. */
  readJson<S extends z.ZodType>(rel: string, schema: S): Promise<ParsedJson<z.infer<S>>>;
  /** Writes a file through a temporary one and a rename, so a reader never sees half of it. */
  writeFile(rel: string, data: string | Uint8Array): Promise<void>;
  mkdir(rel: string): Promise<void>;
  readdir(rel: string): Promise<Dirent[]>;
  stat(rel: string): Promise<Stats>;
  /** False when nothing is there; a refused path is still an error. */
  exists(rel: string): Promise<boolean>;
  /** Moves a file or folder; both ends must be writable. */
  rename(from: string, to: string): Promise<void>;
  rm(rel: string): Promise<void>;
  rmdir(rel: string): Promise<void>;
  open(rel: string): Promise<FileHandle>;
  /** The files under a folder, as paths relative to it with `/`, sorted. Links are not followed, OS metadata is skipped; a missing folder has none. */
  walk(rel: string): Promise<string[]>;
  /** The names of the project folders of `projects/`: real folders, not links, and not hidden. */
  projects(): Promise<string[]>;
  /** A project's name, if a folder of `projects/` has it; `workspace.bad-id` otherwise. */
  projectId(raw: unknown): Promise<string>;
  /** Calls back with the absolute path of each change under `rel`; returns what stops the watch. */
  watch(rel: string, listener: (path: string) => void): () => void;
}

const errnoOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code;

export function createWorkspace(root: string, policy: WorkspacePolicy): Workspace {
  const base = resolve(root);
  const realBase = realpathSync(base);
  const realSegments = realBase.split(sep);
  const read = policy.read.map(entryOf);
  const write = policy.write.map(entryOf);
  let temporary = 0;

  const allowed = (segments: string[], mode: WorkspaceMode) => (mode === 'read' ? read : write).some((entry) => grants(entry, segments));

  /** Where the path really lands: the real place of its nearest existing part, then the names that do not exist yet. */
  const landing = (abs: string): string => {
    const tail: string[] = [];
    for (let probe = abs; ; ) {
      try {
        return join(realpathSync(probe), ...tail);
      } catch (err) {
        const code = errnoOf(err);
        if (code !== 'ENOENT' && code !== 'ENOTDIR') throw new WorkspaceError('workspace.outside', 'The path cannot be followed.');
        let dangling = false;
        try {
          lstatSync(probe);
          dangling = true;
        } catch {
          // Nothing there at all: look at its parent.
        }
        // A link that points nowhere is where a write would create its target: refuse it, wherever it points.
        if (dangling) throw new WorkspaceError('workspace.outside', 'The path is a link that leads nowhere.');
        const parent = dirname(probe);
        if (parent === probe) throw new WorkspaceError('workspace.outside', 'The path leaves the repository.');
        tail.unshift(basename(probe));
        probe = parent;
      }
    }
  };

  const resolveIn = (rel: string, mode: WorkspaceMode): string => {
    const segments = pathSegments(rel);
    if (!allowed(segments, mode)) {
      throw new WorkspaceError('workspace.not-allowed', mode === 'write' ? `Writing to "${rel}" is not allowed.` : `Reading "${rel}" is not allowed.`);
    }
    const abs = join(base, ...segments);
    const real = landing(abs).split(sep);
    const inside = real.length >= realSegments.length && realSegments.every((name, i) => name === real[i]);
    if (!inside) throw new WorkspaceError('workspace.outside', `"${rel}" leads outside the repository.`);
    // What a link inside the repository leads to is judged like what the path says.
    const there = real.slice(realSegments.length);
    if (!allowed(there, mode)) throw new WorkspaceError('workspace.not-allowed', `"${rel}" leads to a place that ${mode === 'write' ? 'may not be written' : 'may not be read'}.`);
    return abs;
  };

  const ws: Workspace = {
    root: base,
    resolve: resolveIn,
    contains(rel) {
      try {
        resolveIn(rel, 'read');
        return true;
      } catch {
        return false;
      }
    },
    readFile: (rel) => readFile(resolveIn(rel, 'read'), 'utf8'),
    async readJson(rel, schema) {
      return parseJson(await readFile(resolveIn(rel, 'read'), 'utf8'), schema, rel);
    },
    async writeFile(rel, data) {
      const temp = `${rel}.${process.pid}-${++temporary}.tmp`;
      const tempAbs = resolveIn(temp, 'write');
      try {
        await writeFile(tempAbs, data);
        await rename(tempAbs, resolveIn(rel, 'write'));
      } catch (err) {
        await rm(tempAbs, { force: true }).catch(() => {});
        throw err;
      }
    },
    async mkdir(rel) {
      await mkdir(resolveIn(rel, 'write'), { recursive: true });
    },
    readdir: (rel) => readdir(resolveIn(rel, 'read'), { withFileTypes: true }),
    stat: (rel) => stat(resolveIn(rel, 'read')),
    async exists(rel) {
      try {
        await lstat(resolveIn(rel, 'read'));
        return true;
      } catch (err) {
        if (err instanceof WorkspaceError) throw err;
        return false;
      }
    },
    async rename(from, to) {
      const source = resolveIn(from, 'write');
      const target = resolveIn(to, 'write');
      await rename(source, target);
    },
    async rm(rel) {
      await rm(resolveIn(rel, 'write'), { recursive: true, force: true });
    },
    async rmdir(rel) {
      await rmdir(resolveIn(rel, 'write'));
    },
    open: (rel) => open(resolveIn(rel, 'read'), 'r'),
    async walk(rel) {
      const out: string[] = [];
      const visit = async (folder: string, prefix: string): Promise<void> => {
        for (const entry of await readdir(resolveIn(folder, 'read'), { withFileTypes: true })) {
          if (OS_METADATA.has(entry.name)) continue;
          const path = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) await visit(`${folder}/${entry.name}`, path);
          else if (entry.isFile()) out.push(path);
        }
      };
      try {
        await visit(rel, '');
      } catch (err) {
        if (err instanceof WorkspaceError) throw err;
        if (errnoOf(err) !== 'ENOENT' && errnoOf(err) !== 'ENOTDIR') throw err;
      }
      return out.sort();
    },
    async projects() {
      try {
        return (await ws.readdir('projects')).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name).sort();
      } catch (err) {
        if (err instanceof WorkspaceError) throw err;
        return [];
      }
    },
    async projectId(raw) {
      const name = projectName(raw);
      if (!(await ws.projects()).includes(name)) throw new WorkspaceError('workspace.bad-id', `Project "${name}" does not exist in projects/.`);
      return name;
    },
    watch(rel, listener) {
      const folder = resolveIn(rel, 'read');
      const watcher = watchFs(folder, { recursive: true }, (_event, name) => {
        if (name) listener(join(folder, name.toString()));
      });
      return () => watcher.close();
    },
  };
  return ws;
}

/** A project's name, if a folder of `projects/` has it (`Workspace.projectId`, as a function). */
export const projectId = (ws: Workspace, raw: unknown): Promise<string> => ws.projectId(raw);
