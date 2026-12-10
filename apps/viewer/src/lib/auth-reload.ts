/**
 * What the viewer does when the local API answers 401 (apps/server/src/guard.ts): its token is stale, because the server
 * restarted and made a new one, and the page's cookie still holds the old one. A reload fetches the new cookie, so the first
 * 401 costs one reload. A 401 that comes back right after that reload is not a restart (the page is not the server's own, or
 * the cookie is blocked), so the viewer stops and says so instead of reloading in a loop.
 *
 * The decision is pure so node tests reach it; api.ts keeps the sessionStorage access.
 */

/** Where the time of the last recovery reload is kept, per tab. */
export const AUTH_RELOAD_KEY = 'diorama:auth-reload';

/** A 401 within this many milliseconds of the reload is not a restart. */
export const AUTH_RELOAD_WINDOW_MS = 10_000;

/** `reload` for a stale token, `show-error` when a reload just happened and did not help. */
export function authRecovery(now: number, lastReloadAt: number | null): 'reload' | 'show-error' {
  if (lastReloadAt === null) return 'reload';
  // A stored time in the future (the clock went back) says nothing about a reload that already helped or not: allow one.
  if (lastReloadAt > now) return 'reload';
  return now - lastReloadAt < AUTH_RELOAD_WINDOW_MS ? 'show-error' : 'reload';
}

/** The time stored under `AUTH_RELOAD_KEY`, or null when storage holds nothing usable. */
export function readLastReload(stored: string | null): number | null {
  if (!stored) return null;
  const at = Number(stored);
  return Number.isFinite(at) ? at : null;
}

/** The error a call rejects with once the recovery gave up, so the load screen can tell it from a server that is down. */
export class ApiUnauthorizedError extends Error {
  readonly code = 'api.unauthorized';
}

/** True for the error `ApiUnauthorizedError` describes, whatever realm made it. */
export function isApiUnauthorized(error: unknown): boolean {
  return error instanceof ApiUnauthorizedError || (error as { code?: unknown } | null)?.code === 'api.unauthorized';
}
