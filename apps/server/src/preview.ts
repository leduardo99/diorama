/**
 * The preview route (`GET /__api/preview?project=<id>&sheet=<sheet>&page=<n>`, REND-01, D-29, D-45): a sheet page's image,
 * answered from the project's render cache (`<project>/.diorama/cache/`, apps/cli/render/cache.ts), so what the viewer shows
 * is the image export writes and the checks read. The server never renders: on a cache hit it answers the stored bytes (200),
 * and on a miss it queues the existing `export` job for that one sheet and answers with the job (202), which keeps Chromium and
 * the pixel worker in the command's process and the queue's one-export-at-a-time rule.
 *
 * The key is computed exactly as the exporter computes it: the sheet's closure by content, the engine hash, the backend's id and
 * version (apps/cli/render/versions.ts), the project's default export options, and the lock values the entry read
 * (`readValueOf`, the one resolver of a read-set, so a token edit misses a preview exactly when it misses the export).
 *
 * The disk is the workspace's alone: `workspaceCacheStore` and `workspaceSourceReader` are the cache's and the key's injected
 * disk access over it, so this file imports no file-system module and nothing of apps/cli/render/node-store.ts. A request names
 * a project and a sheet by id; both are checked (`projectId`, `sheetId`) before a path is built, and the only files read or
 * written are under `projects/<id>/.diorama/cache/` (the cache), `projects/<id>/` (sheet code, lock, config) and the engine's
 * source files (read-only, for the engine hash).
 */

import type { Context } from 'hono';
import { previewQuerySchema, projectConfigSchema, renderRequestSchema, validate, type ProjectConfig, type RenderRequest } from '@diorama/schema';
import { directionOfLock } from '../../cli/direction-registry';
import { byCodeUnit } from '../../cli/hashing';
import { createRenderCache, type CacheStore, type RenderCache } from '../../cli/render/cache';
import type { ListDir, SourceRead } from '../../cli/render/closure';
import { engineHash, isEngineFile } from '../../cli/render/engine-hash';
import { createKeyer, type KeyBackend } from '../../cli/render/key';
import { createLockStamp, readValueOf } from '../../cli/render/lock-hash';
import { PLAYWRIGHT_MANIFEST, chromiumVersion, pixelVersion } from '../../cli/render/versions';
import type { Job, PreviewQueued } from './contract';
import { SchemaError, WorkspaceError, projectName, sheetId, type Workspace } from './workspace';

/** Where a project keeps its render cache, from the project folder. */
const CACHE_DIR = '.diorama/cache';

const errnoOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code;
const MISSING = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);

/** The bytes of a file through the workspace (never text: an image is not UTF-8), or null when nothing is there. A refused path is an error. */
async function readBytes(ws: Workspace, rel: string): Promise<Uint8Array | null> {
  let handle: Awaited<ReturnType<Workspace['open']>> | undefined;
  try {
    handle = await ws.open(rel);
    return new Uint8Array(await handle.readFile());
  } catch (err) {
    if (err instanceof WorkspaceError) throw err;
    if (MISSING.has(errnoOf(err) ?? '')) return null;
    throw err;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * The cache folder of a project as a `CacheStore` (apps/cli/render/cache.ts) over the workspace: bytes in and out, folders made
 * on a write, files listed with their sizes. A path that leaves the cache folder is refused by the workspace itself (no `..`).
 */
export function workspaceCacheStore(ws: Workspace, project: string): CacheStore {
  const at = (rel: string) => `projects/${projectName(project)}/${CACHE_DIR}/${rel}`;
  return {
    read: (rel) => readBytes(ws, at(rel)),
    async write(rel, data) {
      const file = at(rel);
      await ws.mkdir(file.slice(0, file.lastIndexOf('/')));
      await ws.writeFile(file, data);
    },
    async list(dir) {
      let names: string[];
      try {
        names = (await ws.readdir(at(dir))).filter((entry) => entry.isFile()).map((entry) => entry.name).sort(byCodeUnit);
      } catch (err) {
        if (err instanceof WorkspaceError) throw err;
        if (MISSING.has(errnoOf(err) ?? '')) return [];
        throw err;
      }
      const files = await Promise.all(names.map(async (name) => {
        try {
          return { name, bytes: (await ws.stat(at(`${dir}/${name}`))).size };
        } catch {
          return null;
        }
      }));
      return files.filter((file) => file !== null);
    },
    remove: (rel) => ws.rm(at(rel)),
  };
}

/**
 * The repository's files as the key's and the engine hash's injected reads (apps/cli/render/closure.ts), by path from the
 * root, answering exactly as `nodeSourceReader` does: a file that cannot be read is absent, a folder lists its files and its
 * folders (with a trailing `/`) in code-unit order. Anything the workspace refuses is absent too.
 */
export function workspaceSourceReader(ws: Workspace): { read: SourceRead; list: ListDir } {
  return {
    async read(rel) {
      try {
        return await readBytes(ws, rel);
      } catch {
        return null;
      }
    },
    async list(dir) {
      try {
        const entries = await ws.readdir(dir);
        return entries.filter((entry) => entry.isFile() || entry.isDirectory()).map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)).sort(byCodeUnit);
      } catch {
        return [];
      }
    },
  };
}

/** Everything a preview needs of the rest of the server. */
export interface PreviewOptions {
  ws: Workspace;
  /** Queues the export job of one sheet of a project (its path under `sheets/`, no extension), or answers the one already queued or running for it. */
  queueExport(project: string, sheet: string): Promise<Job>;
}

export interface Preview {
  /** Answers one request, or throws what `failure` (app.ts) turns into a 4xx: a refused id or path, a body that does not fit its schema. */
  handle(c: Context): Promise<Response>;
  /** The engine's files changed: the engine hash is computed again by the next request. */
  engineChanged(path: string): void;
}

const MIME = { png: 'image/png', jpeg: 'image/jpeg' } as const;

const reply = (status: number, body: Record<string, unknown>) => Response.json({ ok: false, ...body }, { status, headers: { 'cache-control': 'no-store' } });

export function createPreview({ ws, queueExport }: PreviewOptions): Preview {
  // The engine hash covers ~150 files: read once through the workspace, and again only when the change feed says one changed.
  let engine: Promise<string> | undefined;
  const engineOf = () => {
    engine ??= (async () => {
      const reader = workspaceSourceReader(ws);
      return engineHash(reader.read, reader.list);
    })().catch((err) => {
      engine = undefined;
      throw err;
    });
    return engine;
  };

  // One cache object per project: its writes (the recency counter, a repaired entry) go one after another within this server.
  const caches = new Map<string, RenderCache>();
  const cacheOf = (project: string) => {
    let cache = caches.get(project);
    if (!cache) caches.set(project, (cache = createRenderCache(workspaceCacheStore(ws, project))));
    return cache;
  };

  // Chromium's version is read once from Playwright's manifest, the way the backend reads it.
  let chromium: Promise<string | null> | undefined;
  const chromiumOf = () =>
    (chromium ??= (async () => {
      const bytes = await readBytes(ws, PLAYWRIGHT_MANIFEST).catch(() => null);
      return bytes ? chromiumVersion(new TextDecoder().decode(bytes), process) : null;
    })());

  /** The backend a project's lock names, as the exporter keys it; null when this server cannot tell Chromium's version without starting it. */
  async function backendOf(lockText: string | null): Promise<KeyBackend | null> {
    let direction;
    try {
      direction = directionOfLock(lockText);
    } catch (err) {
      throw new SchemaError({ code: 'schema.invalid-value', path: ['direction'], hint: (err as Error).message }, 'style.lock.json');
    }
    if (direction.backend === 'pixel') return { id: 'pixel', version: pixelVersion(process) };
    const version = await chromiumOf();
    return version === null ? null : { id: 'chromium', version };
  }

  return {
    engineChanged(path) {
      if (isEngineFile(path)) engine = undefined;
    },

    async handle(c) {
      // The query, strictly: a repeated field is an array, which the schema refuses like any other wrong type.
      const raw: Record<string, string | string[]> = {};
      for (const [name, value] of new URL(c.req.url).searchParams) raw[name] = name in raw ? [...[raw[name]].flat(), value] : value;
      const query = validate(raw, previewQuerySchema);
      if (!query.ok) throw new SchemaError(query.issues[0], 'the preview query');
      const page = query.value.page === undefined ? 0 : Number(query.value.page);

      // Ids first: nothing below builds a path from anything the workspace has not accepted.
      const project = await ws.projectId(query.value.project);
      const sheet = sheetId(query.value.sheet);
      const dir = `projects/${project}`;
      const sheetFile = `${sheet}.ts`;
      if (!(await ws.exists(`${dir}/sheets/${sheetFile}`))) throw new WorkspaceError('workspace.not-found', `Project "${project}" has no sheet "${sheetFile}".`);

      // The options the export uses with no flags: the project's own `scale` and `format` (apps/cli/export.ts, cli.ts `renderedSheet`).
      let config: ProjectConfig = {};
      if (await ws.exists(`${dir}/diorama.config.json`)) {
        const read = await ws.readJson(`${dir}/diorama.config.json`, projectConfigSchema);
        if (!read.ok) throw new SchemaError(read.issues[0], `${dir}/diorama.config.json`);
        config = read.value;
      }
      const request = validate({
        project,
        sheet: sheetFile,
        options: { ...(config.scale ? { scale: Number(config.scale) } : {}), ...(config.format ? { format: config.format } : {}), mockup: false, trim: false, noJson: false },
      }, renderRequestSchema);
      if (!request.ok) throw new SchemaError(request.issues[0], `${dir}/diorama.config.json`);

      const lockBytes = await readBytes(ws, `${dir}/style.lock.json`);
      const backend = await backendOf(lockBytes ? new TextDecoder().decode(lockBytes) : null);
      if (!backend) return reply(503, { code: 'preview.no-backend', error: 'The preview cannot tell which Chromium the export uses; the exported file is the image.' });

      // A fresh reader per request: the closure of a sheet is read as the files are now. The engine hash is the long-lived one.
      const { read, list } = workspaceSourceReader(ws);
      const key = await createKeyer({ read, list, projectDir: dir, backend, engine: await engineOf() }).sheetKey(request.value as RenderRequest);
      const stamp = await createLockStamp(read, list, dir)();
      const stored = await cacheOf(project).get(key, readValueOf(stamp));

      if (!stored) {
        const job = await queueExport(project, sheet);
        return Response.json({ job } satisfies PreviewQueued, { status: 202, headers: { 'cache-control': 'no-store' } });
      }
      const bytes = stored.pages[page];
      if (!bytes) return reply(400, { code: 'preview.bad-page', error: `The sheet has ${stored.pages.length} page${stored.pages.length === 1 ? '' : 's'}; page ${page} does not exist.` });
      return new Response(bytes as BodyInit, {
        status: 200,
        headers: { 'content-type': MIME[stored.format], 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' },
      });
    },
  };
}
