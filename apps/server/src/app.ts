/**
 * The viewer's API: a Hono app answering the `/__api/*` routes. In development the `diorama-api`
 * plugin mounts it inside Vite's dev server (`getRequestListener`, vite.config.ts), so `npm run view`
 * stays one command and one process; `npm run server` (apps/server/src/main.ts) runs it alone.
 *
 * `createApp` builds the app from options with no module-level state, so each test builds its own
 * (the commands it runs, its queue of jobs, its events). What it serves are the projects of `projects/`
 * alone (apps/cli/project.ts, `VIEWER_ROOTS`): the samples of `examples/` are never listed, opened,
 * deleted or saved into; `npm run example` copies one in.
 *
 * The commands that write run as jobs (jobs.ts): `POST /__api/jobs` queues one, `GET /__api/jobs` lists them, and
 * `GET /__api/events` streams what happens to them and to the catalog as Server-Sent Events (contract.ts, events.ts).
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { deleteBodySchema, deleteProjectBodySchema, jobRequestSchema, paletteUploadBodySchema, parseJson, restoreBodySchema, restoreProjectBodySchema } from '@diorama/schema';
import type { z } from 'zod';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { EXAMPLE_LOCK, lockHolder } from '../../cli/lock';
import { cliArgs, jobTarget } from './cli-args';
import type { Job, JobProgress } from './contract';
import { EventHub, watchCatalog, type ChangeSource } from './events';
import { JobQueue, parseProgressLine, type CommandResult, type JobRequest } from './jobs';
import { buildAssetCatalog, buildProjectCatalog } from './catalog';
import { PALETTE_UPLOAD_MAX_BASE64, PaletteError, storePaletteUpload } from './palette-upload';
import { createPreview } from './preview';
import { deleteAsset, deleteProject, planDelete, restoreAsset, restoreProject } from './assets-fs';
import { STATE_DIR, SERVER_POLICY, SchemaError, WorkspaceError, createWorkspace, projectName, type Workspace } from './workspace';

/**
 * The API's routes, in the order the plugin mounted them. The dev server forwards a request to the
 * app when its path borders one of these on "/", "." or the end (connect's rule in Vite), so a path
 * that is no route still falls through to Vite; `npm run server` answers each of them the same way.
 */
export const API_ROUTES = [
  '/__api/server',
  '/__api/assets',
  '/__api/projects',
  '/__api/asset-files',
  '/__api/delete',
  '/__api/restore',
  '/__api/delete-project',
  '/__api/restore-project',
  '/__api/example-run',
  '/__api/preview',
  '/__api/palette-upload',
] as const;

/** The routes of the jobs and their events: `/__api/jobs`, `/__api/jobs/<id>` and `/__api/events` (GET). */
export const JOB_ROUTES = ['/__api/jobs', '/__api/events'] as const;

/**
 * Whether a dev-server path goes to the API: it borders a route on "/", "." or the end, the rule
 * the plugin's connect mounts applied (Vite vendors connect). Anything else falls through to Vite.
 */
export const isApiPath = (path: string): boolean =>
  [...API_ROUTES, ...JOB_ROUTES].some((route) => path.startsWith(route) && (path.length === route.length || path[route.length] === '/' || path[route.length] === '.'));

export type { CommandResult };

/**
 * Runs a job's command: its script and arguments in the repository, resolving its plain-text output. The lines
 * `--progress` prints go to `onProgress`, not into the output.
 */
export type CommandRunner = (args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }, onProgress?: (progress: JobProgress) => void) => Promise<CommandResult>;

export interface AppOptions {
  /** The repository root: the viewer's projects live in `projects/` under it. */
  root: string;
  /** What runs the jobs' commands; the default is `node --import tsx` like the npm scripts. */
  run?: CommandRunner;
  /** Where file changes come from, for `catalog.changed` and `example.changed`; without it, only the jobs' events are sent. */
  changes?: ChangeSource;
  /** How often an open event stream gets a comment line that keeps the connection open. */
  heartbeatMs?: number;
  /**
   * Runs before every route: the Host, Origin and token checks (apps/server/src/guard.ts). Every server that listens passes
   * one (the dev server and `npm run server`); an app built without it is for tests that call it in process.
   */
  guard?: MiddlewareHandler;
  /** Every file the API touches goes through it; the default is the repository with the API's own policy (workspace.ts). */
  workspace?: Workspace;
}

/** An open event stream gets a comment this often, so no proxy or browser closes a quiet connection. */
export const HEARTBEAT_MS = 15_000;

/** How long the preview route gathers one project's cache misses into a single export (see `queueExport`). */
export const PREVIEW_BATCH_MS = 100;

// Same entry point as the npm scripts, without a shell. stderr is read line by line: a progress line of `--progress`
// is reported as it comes and left out of the output, which keeps stdout then stderr as the command printed them.
export const runCommand: CommandRunner = (args, options, onProgress) =>
  new Promise((resolveRun) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ...args], { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let partial = '';
    const take = (line: string) => {
      const progress = parseProgressLine(line);
      if (progress) onProgress?.(progress);
      else stderr += `${line}\n`;
    };
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (partial + chunk).split('\n');
      partial = lines.pop() ?? '';
      lines.forEach(take);
    });
    child.on('error', (err) => resolveRun({ ok: false, output: err.message }));
    child.on('close', (code) => {
      if (partial) take(partial);
      resolveRun({ ok: code === 0, output: (stdout + stderr).trim() });
    });
  });

const json = (c: Context, status: ContentfulStatusCode, body: unknown) => c.json(body, status);

/** What a refusal of the workspace answers: a name that is no id or no path is a 400, a path that gets out or a write outside the policy is a 403. */
const STATUS: Record<WorkspaceError['code'], ContentfulStatusCode> = {
  'workspace.bad-id': 400,
  'workspace.bad-path': 400,
  'workspace.not-found': 400,
  'workspace.conflict': 400,
  'workspace.outside': 403,
  'workspace.not-allowed': 403,
};

/** The answer to a failed request: a body that does not fit its schema or a path the workspace refuses is data the viewer maps by `code`. */
function failure(err: unknown): { status: ContentfulStatusCode; body: Record<string, unknown> } {
  if (err instanceof PaletteError) return { status: 400, body: { ok: false, error: err.message, code: err.code } };
  if (err instanceof WorkspaceError) return { status: STATUS[err.code], body: { ok: false, error: err.message, code: err.code } };
  if (err instanceof SchemaError) return { status: 400, body: { ok: false, error: err.message, code: err.issue.code, path: err.issue.path, hint: err.issue.hint } };
  return { status: 500, body: { ok: false, error: err instanceof Error ? err.message : String(err) } };
}

function sendError(c: Context, err: unknown) {
  const { status, body } = failure(err);
  return json(c, status, body);
}

// Mutating endpoints only accept JSON: a cross-site form post cannot send that without a CORS preflight. The body must fit
// its schema before any route looks at a field of it.
async function readJsonBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  if (!String(c.req.header('content-type') ?? '').startsWith('application/json')) {
    throw new SchemaError({ code: 'schema.not-json', path: [], hint: 'Content-Type must be application/json.' }, 'request body');
  }
  const read = parseJson((await c.req.text()) || '{}', schema, 'request body');
  if (!read.ok) throw new SchemaError(read.issues[0], 'request body');
  return read.value;
}

/** The commands that work on a project already in projects/, and so name it by id. */
const ON_PROJECT = new Set(['new-asset', 'new-kit', 'new-outfit-character', 'new-scene', 'gear-items', 'export']);

/**
 * A request body of `POST /__api/jobs` (already checked against `jobRequestSchema`) as the job it asks for. Throws on a bad
 * request. An export or an example runs with `--progress`, for the job's progress.
 */
async function jobRequestOf(ws: Workspace, body: z.infer<typeof jobRequestSchema>): Promise<JobRequest> {
  // An outfit or a scene travels as a file under .diorama/jobs/, which is removed when the job ends.
  const dir = `${STATE_DIR}/jobs/${randomUUID()}`;
  let made = false;
  const cleanup = () => (made ? ws.rm(dir) : undefined);
  try {
    if (body.command === 'new-project') projectName(body.name);
    else if (ON_PROJECT.has(body.command)) await ws.projectId((body as { project: string }).project);
    let outfitFile: string | undefined;
    if (body.command === 'new-outfit-character' || body.command === 'new-scene') {
      const file = `${dir}/${body.command === 'new-scene' ? 'scene.json' : 'outfit.json'}`;
      await ws.mkdir(dir);
      made = true;
      await ws.writeFile(file, JSON.stringify(body.command === 'new-scene' ? body.scene : body.outfit, null, 2));
      outfitFile = ws.resolve(file, 'read');
    }
    const args = cliArgs(body, outfitFile);
    const target = jobTarget(body);
    if (body.command === 'export' || body.command === 'example') args.push('--progress');
    return { command: body.command, ...target, args, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

export function createApp({ root, run = runCommand, changes, heartbeatMs = HEARTBEAT_MS, guard, workspace }: AppOptions) {
  const ws = workspace ?? createWorkspace(root, SERVER_POLICY);
  const app = new Hono();
  if (guard) app.use('*', guard);
  const hub = new EventHub();
  // Plain text output: no ANSI colors.
  const { FORCE_COLOR: _forceColor, ...env } = process.env;
  const queue = new JobQueue({ hub, run: (args, onProgress) => run(args, { cwd: root, env: { ...env, NO_COLOR: '1' } }, onProgress) });

  /** Routes that write answer 405 to anything but POST; the rest answer every method. */
  const postOnly = (handler: (c: Context) => Promise<Response>) => async (c: Context) => {
    if (c.req.method !== 'POST') return json(c, 405, { ok: false, error: 'Use POST.' });
    try {
      return await handler(c);
    } catch (err) {
      return sendError(c, err);
    }
  };

  // `npm run example` brings the sample in one run at a time (apps/cli/lock.ts). A run is going on while this server has
  // one queued or running (from the moment it is asked for, before the script takes the lock) or while another process
  // holds the lock (a terminal, another server): "Try the sample" shows it as running and does not start another.
  const exampleJob = (): Job | undefined => queue.list().find((job) => job.command === 'example' && (job.state === 'queued' || job.state === 'running'));
  const exampleRun = (): { running: boolean; startedAt?: string } => {
    const job = exampleJob();
    const holder = lockHolder(join(root, EXAMPLE_LOCK));
    if (job || holder) return { running: true, startedAt: job ? (job.startedAt ?? job.queuedAt) : (holder?.startedAt || undefined) };
    return { running: false };
  };
  // example.changed: sent when the run's state changes, whether this server's job or another process's lock changed it.
  let exampleSent = JSON.stringify({ running: false });
  const notifyExample = () => {
    const state = exampleRun();
    const key = JSON.stringify(state);
    if (key === exampleSent) return;
    exampleSent = key;
    hub.emit({ event: 'example.changed', data: state });
  };
  hub.subscribe((event) => {
    if ((event.event === 'job.queued' || event.event === 'job.started' || event.event === 'job.finished') && event.data.job.command === 'example') notifyExample();
  });
  if (changes) watchCatalog({ root, changes, hub, lock: EXAMPLE_LOCK, onLock: notifyExample });

  // The preview route (preview.ts) never renders: on a miss it asks for the export of that sheet. A sheet already on its way (an
  // export queued for it, or running with it) answers with that job, so many requests for one sheet queue one export (T-02-51); a
  // queued export of its whole project or of a folder of it covers it too. The misses of one project that arrive within
  // PREVIEW_BATCH_MS (a grid mounting its tiles, a cache that is cold after an engine change) go into ONE export of all their sheets,
  // one process and one type check instead of one each, and every one of them is answered with that job.
  const covers = (job: Job, sheet: string) => job.subpaths.length === 0 || job.subpaths.some((path) => path === sheet || (path.endsWith('/') && sheet.startsWith(path)));
  const gathering = new Map<string, { sheets: Set<string>; job: Promise<Job> }>();
  const queueExport = (project: string, sheet: string): Promise<Job> => {
    const active = queue.list().find((job) => job.command === 'export' && job.project === project && (job.state === 'queued' || job.state === 'running') && covers(job, sheet));
    if (active) return Promise.resolve(active);
    let batch = gathering.get(project);
    if (!batch) {
      const sheets = new Set<string>();
      const job = new Promise<Job>((resolveJob, rejectJob) => {
        setTimeout(() => {
          gathering.delete(project);
          jobRequestOf(ws, { command: 'export', project, subpaths: [...sheets].sort() }).then((request) => resolveJob(queue.submit(request).job), rejectJob);
        }, PREVIEW_BATCH_MS);
      });
      batch = { sheets, job };
      gathering.set(project, batch);
    }
    batch.sheets.add(sheet);
    return batch.job;
  };
  const preview = createPreview({ ws, queueExport });
  // The engine hash is computed again when a file it covers changes (the dev server's watcher sees the whole repository).
  changes?.((path) => preview.engineChanged(relative(root, path).split(sep).join('/')));

  const handlers: Record<(typeof API_ROUTES)[number], (c: Context) => Promise<Response> | Response> = {
    // Who this server is: `npm run game` asks, to tell this repository's dev server from any other program on its port.
    '/__api/server': (c) => json(c, 200, { app: 'diorama', root }),

    '/__api/assets': async (c) => {
      try {
        return json(c, 200, await buildAssetCatalog(ws));
      } catch (err) {
        return sendError(c, err);
      }
    },

    '/__api/projects': async (c) => {
      try {
        return json(c, 200, await buildProjectCatalog(ws));
      } catch (err) {
        return sendError(c, err);
      }
    },

    // The exact files a delete would move, so the confirm dialog shows what the server will really do.
    '/__api/asset-files': async (c) => {
      try {
        return json(c, 200, await planDelete(ws, c.req.query('project'), c.req.query('subpath')));
      } catch (err) {
        return sendError(c, err);
      }
    },

    // Deleting moves files into .diorama-trash/assets/<project>/<id>/ so it can be undone.
    '/__api/delete': postOnly(async (c) => {
      const body = await readJsonBody(c, deleteBodySchema);
      const result = await deleteAsset(ws, body.project, body.subpath, { deleteSheet: body.deleteSheet === true });
      return json(c, 200, { ok: true, ...result });
    }),

    '/__api/restore': postOnly(async (c) => {
      const body = await readJsonBody(c, restoreBodySchema);
      return json(c, 200, { ok: true, ...(await restoreAsset(ws, body.project, body.trashId)) });
    }),

    // Deleting a project of projects/ moves the whole folder to <repo>/.diorama-trash/projects/ so it can be undone too.
    '/__api/delete-project': postOnly(async (c) => {
      const body = await readJsonBody(c, deleteProjectBodySchema);
      return json(c, 200, { ok: true, ...(await deleteProject(ws, body.project)) });
    }),

    '/__api/restore-project': postOnly(async (c) => {
      const body = await readJsonBody(c, restoreProjectBodySchema);
      return json(c, 200, { ok: true, ...(await restoreProject(ws, body.project, body.trashId)) });
    }),

    '/__api/example-run': (c) => json(c, 200, exampleRun()),

    // A palette file of the New project dialog: parsed and answered with the ramps proposed, and stored (content-addressed, under
    // .diorama/uploads/) only when it parses, for the new-project job to read (palette-upload.ts).
    '/__api/palette-upload': postOnly(async (c) => {
      // A body far over the cap is refused before it is read; the handler checks what is left against the cap again, decoded.
      if (Number(c.req.header('content-length') ?? 0) > PALETTE_UPLOAD_MAX_BASE64 + 4096) throw new PaletteError('palette.too-large', 'The file is bigger than 1 MB: that is not a palette.');
      return json(c, 200, { ok: true, ...(await storePaletteUpload(ws, await readJsonBody(c, paletteUploadBodySchema))) });
    }),

    // A sheet page's image from the render cache, or the export job that makes it (preview.ts).
    '/__api/preview': async (c) => {
      if (c.req.method !== 'GET') return json(c, 405, { ok: false, error: 'Use GET.' });
      try {
        return await preview.handle(c);
      } catch (err) {
        return sendError(c, err);
      }
    },
  };

  for (const route of API_ROUTES) {
    const handler = handlers[route];
    // A mounted route matches its path bordered on "/", "." or the end (connect's rule in Vite).
    for (const pattern of [route, `${route}/*`, `${route}.*`]) app.all(pattern, handler);
  }

  const getOnly = (c: Context) => json(c, 405, { ok: false, error: 'Use GET.' });

  // POST queues a job (202, the job); GET lists the jobs queued, running and the last finished.
  app.all('/__api/jobs', async (c) => {
    if (c.req.method === 'GET') return json(c, 200, queue.list());
    if (c.req.method !== 'POST') return json(c, 405, { ok: false, error: 'Use GET or POST.' });
    let request: JobRequest;
    try {
      request = await jobRequestOf(ws, await readJsonBody(c, jobRequestSchema));
    } catch (err) {
      // A request that cannot become a job is the caller's: 400 (a refusal of the workspace may be a 403), never a 500.
      const { status, body } = failure(err);
      return json(c, status === 500 ? 400 : status, body);
    }
    if (request.command === 'example') {
      // "Try the sample" again while this server brings it in answers that job; while another process does, a 409.
      const running = exampleJob();
      if (running) {
        await request.cleanup?.();
        return json(c, 202, { job: running });
      }
      if (lockHolder(join(root, EXAMPLE_LOCK))) {
        await request.cleanup?.();
        return json(c, 409, { ok: false, running: true, error: 'npm run example is already running: it brings the sample in.' });
      }
    }
    return json(c, 202, { job: queue.submit(request).job });
  });

  app.all('/__api/jobs/:id', (c) => {
    if (c.req.method !== 'GET') return getOnly(c);
    const job = queue.get(c.req.param('id'));
    return job ? json(c, 200, job) : json(c, 404, { ok: false, error: `No job ${c.req.param('id')}.` });
  });

  // Every event of the hub, as it happens; a comment line keeps a quiet connection open.
  app.all('/__api/events', (c) => {
    if (c.req.method !== 'GET') return getOnly(c);
    return streamSSE(c, async (stream) => {
      const stop = hub.subscribe((event) => {
        void stream.writeSSE({ event: event.event, data: JSON.stringify(event.data) });
      });
      const beat = setInterval(() => void stream.write(': keep-alive\n\n'), heartbeatMs);
      // The first bytes open the stream at once (EventSource fires "open"), and say how soon to reconnect.
      await stream.write('retry: 2000\n: connected\n\n');
      await new Promise<void>((resolveStream) => stream.onAbort(resolveStream));
      clearInterval(beat);
      stop();
    });
  });

  return app;
}
