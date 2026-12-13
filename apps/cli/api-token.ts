/**
 * The per-run token of the local API (D-20). A server that exposes the API (`npm run view`, `npm run server`) creates one
 * random token when it starts listening and keeps it in `<root>/.diorama/api-<port>.token`, a file only its owner reads
 * (mode 0600; Windows does not enforce modes, so there the folder's own access rights are all there is). The viewer gets
 * the token in an HttpOnly cookie named after the port (cookies ignore ports, so the name must carry it); commands and
 * agents on the same machine read the file and send it as `Authorization: Bearer`. The token is never put in a URL, a
 * log line or a command's output: it is read from the file or the cookie and nowhere else.
 *
 * It lives in `apps/cli` because the commands (`serverOn`, apps/cli/dev-server.ts) read it, and `apps/cli` imports nothing
 * of `apps/server`; the server imports it from here (apps/server/src/token.ts names it for its own files).
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Where a root keeps its per-machine local state (git-ignored). */
export const LOCAL_STATE_DIR = '.diorama';

/** The file that holds the token of the server listening on `port`, for a repository root. */
export const tokenFile = (root: string, port: number): string => join(root, LOCAL_STATE_DIR, `api-${port}.token`);

/** The cookie that carries the token of the server on `port`: one name per port, because a cookie jar ignores ports. */
export const cookieName = (port: number): string => `diorama_api_${port}`;

export interface RunToken {
  /** 32 random bytes, base64url. */
  token: string;
  /** The file it is kept in. */
  file: string;
  cookieName: string;
  /** Removes the file (only while it still holds this token) and the process handlers; safe to call twice. */
  dispose(): void;
}

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;

/**
 * Creates the token of the server on `port` and writes its file whole: a temporary file opened with mode 0600, then renamed,
 * so a reader never sees half a token. The file goes away with `dispose()`, and when the process exits or is stopped by
 * SIGINT or SIGTERM (the handler removes the file, then lets the signal do what it would have done).
 */
export function createRunToken(root: string, port: number): RunToken {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`api-token: ${port} is not a port`);
  const token = randomBytes(32).toString('base64url');
  const file = tokenFile(root, port);
  mkdirSync(join(root, LOCAL_STATE_DIR), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(temporary, `${token}\n`, { mode: 0o600, flag: 'wx' });
  renameSync(temporary, file);

  let disposed = false;
  const onExit = () => dispose();
  const onSignal = (signal: NodeJS.Signals) => {
    dispose();
    // This handler replaced Node's default exit for the signal: put the default back when nobody else listens.
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    process.off('exit', onExit);
    for (const signal of SIGNALS) process.off(signal, onSignal);
    // A newer server on the same port has replaced the file: that one is not ours to remove.
    if (readRunToken(root, port) === token) rmSync(file, { force: true });
  }
  process.on('exit', onExit);
  for (const signal of SIGNALS) process.on(signal, onSignal);

  return { token, file, cookieName: cookieName(port), dispose };
}

/** The token of the server on `port`, or null when its file is missing or empty (no server of this root is listening there). */
export function readRunToken(root: string, port: number): string | null {
  try {
    return readFileSync(tokenFile(root, port), 'utf8').trim() || null;
  } catch {
    return null;
  }
}
