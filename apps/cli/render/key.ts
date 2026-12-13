/**
 * The key of a render (REND-02, D-32): the sha256 of canonical JSON over everything that decides the image and nothing
 * else. By content, never by time: the sheet and its kind, the content hash of every file in its closure
 * (apps/cli/render/closure.ts), the engine's content hash (apps/cli/render/engine-hash.ts), the backend and its version, and
 * the render options, each in one canonical form so an option left out and an option set to its default are one key.
 *
 * This is level 1 of the lookup. Level 2 is the read-set an entry stores (apps/cli/render/cache.ts): the tokens and fields
 * of the style lock the render read, which a later edit of the lock must not have changed (D-38).
 *
 * Disk access is injected, like in the modules it uses.
 */

import { posix } from 'node:path';
import { canonicalJson, sha256 } from '../hashing.js';
import type { RenderGroupRequest, RenderRequest } from './backend.js';
import { createClosureReader, type ListDir, type SourceRead } from './closure.js';
import { engineHash } from './engine-hash.js';

/** Bumped when the shape of the key changes, so an old cache is never read as a new one. */
const KEY_VERSION = 1;

/** The renderer a key is for: `id` and the version it reports (Chromium: the revision and the platform it draws on). */
export interface KeyBackend {
  id: string;
  version: string;
}

export interface KeyParts {
  /** A single sheet, or several drawn into one image (`--grid`, `--compact`). */
  kind: 'sheet' | 'group';
  project: string;
  /** The sheets under `sheets/`: one for a sheet, the members in order for a group. */
  sheets: string[];
  /** The files they reach, with their hashes, sorted by path. */
  closure: [string, string][];
  engine: string;
  backend: KeyBackend;
  /** The options that change what is drawn or written, in canonical form (see `optionsOf`, `groupOptionsOf`). */
  options: Record<string, unknown>;
}

/** The level-1 key: 64 hex characters. */
export function sheetKey(parts: KeyParts): string {
  return sha256(canonicalJson({ v: KEY_VERSION, ...parts }));
}

/** A request's options in one form: a value left out is `null`, a flag left out is `false`. */
export function optionsOf(request: RenderRequest): Record<string, unknown> {
  const o = request.options;
  return {
    scale: o.scale ?? null,
    format: o.format ?? null,
    mockup: o.mockup ?? false,
    trim: o.trim ?? false,
    maxPage: o.trim ? o.maxPage ?? null : null,
    noJson: o.noJson ?? false,
  };
}

/** A group request's options in one form. `outDir` is a copy the exporter makes afterwards, so it is not part of the render. */
export function groupOptionsOf(request: RenderGroupRequest): Record<string, unknown> {
  return {
    layout: request.layout,
    gap: request.gap ?? null,
    cols: request.cols ?? null,
    scale: request.scale ?? null,
    format: request.format ?? null,
    mockup: request.mockup ?? false,
    noJson: request.noJson ?? false,
    sheetName: request.sheetName ?? null,
    folder: request.folder ?? null,
  };
}

export interface Keyer {
  sheetKey(request: RenderRequest): Promise<string>;
  groupKey(request: RenderGroupRequest): Promise<string>;
}

/**
 * The keys of one pass (an export, an inspect) over a project: files are read and hashed once however many sheets reach
 * them, and the engine hash once. `engine` is computed from the files when not given (a test may give its own).
 */
export function createKeyer(options: { read: SourceRead; list: ListDir; projectDir: string; backend: KeyBackend; engine?: string }): Keyer {
  const { read, list, projectDir, backend } = options;
  const closureOf = createClosureReader(read, list, projectDir);
  const engine = () => (options.engine !== undefined ? Promise.resolve(options.engine) : engineHash(read, list));

  const keyOf = async (kind: 'sheet' | 'group', project: string, sheets: string[], requestOptions: Record<string, unknown>) => {
    const files = new Map<string, string>();
    for (const sheet of sheets) for (const [file, sha] of (await closureOf(posix.join(projectDir, 'sheets', sheet))).files) files.set(file, sha);
    const closure = [...files].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return sheetKey({ kind, project, sheets, closure, engine: await engine(), backend, options: requestOptions });
  };

  return {
    sheetKey: (request) => keyOf('sheet', request.project, [request.sheet], optionsOf(request)),
    groupKey: (request) => keyOf('group', request.project, request.sheets, groupOptionsOf(request)),
  };
}
