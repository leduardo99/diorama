import { toast } from 'sonner';
import { currentTranslator } from '../i18n/store';
import { ApiUnauthorizedError, AUTH_RELOAD_KEY, authRecovery, readLastReload } from './auth-reload';
import { jobs, type JobHooks } from './server-events';
import type { PaletteImport } from '@diorama/schema';
import type { AssetFileMeta, DeletePlan, DeleteResult, Job, ProjectMeta } from './types';

/** Set once the page is on its way to a reload, so calls that fail together do not read it as a second refusal. */
let reloading = false;

/**
 * The API refused the page's token (401): the server restarted and its new token is not in this tab's cookie yet. Reloads the
 * page once to fetch it (the caller never settles, the page is going away); a 401 that comes back within seconds of that
 * reload stops here with `errors.apiUnauthorized` instead of looping (lib/auth-reload.ts). Storage is best-effort like the
 * viewer's other storage, but with none the reload could not be remembered, so it is never done.
 */
function unauthorized(): Promise<never> {
  if (reloading) return new Promise<never>(() => {});
  let last: number | null = null;
  let remembered = false;
  const now = Date.now();
  try {
    last = readLastReload(sessionStorage.getItem(AUTH_RELOAD_KEY));
    if (authRecovery(now, last) === 'reload') {
      sessionStorage.setItem(AUTH_RELOAD_KEY, String(now));
      remembered = true;
    }
  } catch {
    // Storage blocked: no way to tell a restart from a loop, so the message is shown.
  }
  if (remembered) {
    reloading = true;
    location.reload();
    return new Promise<never>(() => {});
  }
  const message = currentTranslator().t('errors.apiUnauthorized');
  toast.error(message, { id: 'api-unauthorized', duration: Infinity });
  return Promise.reject(new ApiUnauthorizedError(message));
}

/** A request the server refused: its message, and the `code` its answer carried when it had one (`palette.bad-type`, `workspace.outside`, ...). */
export class ApiError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 401) return unauthorized();
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error ?? body?.output ?? currentTranslator().t('errors.request', { status: res.status }), typeof body?.code === 'string' ? body.code : undefined);
  return body as T;
}

function post<T>(url: string, payload: unknown): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** How a job the viewer ran ended: its command's ok and output (api.run). */
export interface CliResult {
  ok: boolean;
  output: string;
  /** `example` only: another process is bringing the sample in, so this one was not started. */
  running?: boolean;
  /** The finished job, when one ran. */
  job?: Job;
}

/** What the server made of a palette file: the name it stored the file under (the only form a `new-project` job takes) and the ramps it proposes. */
export interface PaletteUpload {
  upload: string;
  proposal: PaletteImport;
}

/** Whether `npm run example` is bringing the sample in: from the viewer, a terminal or another server (apps/cli/lock.ts). */
export interface ExampleRun {
  running: boolean;
  startedAt?: string;
}

export const api = {
  assets: () => request<AssetFileMeta[]>('/__api/assets'),
  projects: () => request<ProjectMeta[]>('/__api/projects'),
  deletePlan: (project: string, subpath: string) =>
    request<DeletePlan>(`/__api/asset-files?${new URLSearchParams({ project, subpath })}`),
  deleteAsset: (input: { project: string; subpath: string; deleteSheet: boolean }) =>
    post<DeleteResult & { ok: true }>('/__api/delete', input),
  restoreAsset: (input: { project: string; trashId: string }) =>
    post<{ ok: true; restored: string[] }>('/__api/restore', input),
  deleteProject: (input: { project: string }) => post<{ ok: true; project: string; trashId: string }>('/__api/delete-project', input),
  restoreProject: (input: { project: string; trashId: string }) => post<{ ok: true; restored: string }>('/__api/restore-project', input),
  // The palette file of the New project tab, as base64: the server parses it, stores it only when it parses, and answers the proposal.
  paletteUpload: (input: { name: string; content: string }) => post<PaletteUpload & { ok: true }>('/__api/palette-upload', input),
  exampleRun: () => request<ExampleRun>('/__api/example-run'),
  // Queues a command as a job (`POST /__api/jobs`) and resolves once it has finished, from the server's events
  // (server-events.ts). A failed command resolves with ok:false and its output; a bad request rejects. An `example`
  // while another process brings the sample in (409) resolves with running:true, since it is no failure.
  run: async (payload: Record<string, unknown>, hooks?: JobHooks): Promise<CliResult> => {
    const res = await fetch('/__api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) return unauthorized();
    const body = await res.json().catch(() => null);
    if (res.status === 409 && body?.running) return { ok: false, running: true, output: body.error ?? '' };
    if (!res.ok) throw new Error(body?.error ?? currentTranslator().t('errors.request', { status: res.status }));
    const job = await jobs.wait((body as { job: Job }).job, hooks);
    return { ok: job.state === 'succeeded', output: job.output ?? '', job };
  },
};
