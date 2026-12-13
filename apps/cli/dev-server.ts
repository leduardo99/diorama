/**
 * Who answers on a dev-server port. The viewer's dev server (vite.config.ts) says at /__api/server that it is Diorama
 * and which folder it serves, so a command reuses a running server only when it is this checkout's: another program, or
 * the dev server of another checkout (another clone, a worktree, an older tool), would serve other code.
 */

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { readRunToken } from './api-token.js';

/** A folder's real path, links followed (the folder itself when it cannot be read). */
export const realDir = (dir: string) => {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
};

export type ServerOnPort = { kind: 'none' | 'ours' | 'other' } | { kind: 'diorama'; root: string };

/**
 * What answers on a port: nothing; this checkout's dev server (`ours`); the dev server of another checkout of Diorama,
 * with the folder it serves; or some other program. The API wants its per-run token (apps/cli/api-token.ts): this
 * checkout's server keeps it in `.diorama/api-<port>.token`, which is read here and sent as a Bearer header, never in
 * the URL. A server that answers 401 is not one this checkout can read (another program, or another checkout's server,
 * which keeps its token in its own folder), and is `other`; the connection is to 127.0.0.1, where the dev server listens.
 */
export async function serverOn(port: number, root = process.cwd()): Promise<ServerOnPort> {
  let response: Response;
  try {
    const token = readRunToken(root, port);
    response = await fetch(`http://127.0.0.1:${port}/__api/server`, {
      headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // Nothing answers (or nothing that speaks HTTP: then the dev server cannot take the port, and says so).
    return { kind: 'none' };
  }
  const body = (await response.json().catch(() => null)) as { app?: unknown; root?: unknown } | null;
  if (!response.ok || body?.app !== 'diorama' || typeof body.root !== 'string') return { kind: 'other' };
  return realDir(body.root) === realDir(root) ? { kind: 'ours' } : { kind: 'diorama', root: body.root };
}
