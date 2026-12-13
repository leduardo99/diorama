/**
 * The API served on its own port (`npm run server`, apps/server/src/main.ts): the same Hono app the dev server mounts, behind
 * the guard (guard.ts), bound to 127.0.0.1 alone. The server creates its per-run token once it knows its port and keeps it in
 * `.diorama/api-<port>.token` until it closes (token.ts). Kept apart from `main.ts` so a test can start one without a process.
 */

import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { createApp, type AppOptions } from './app';
import { guard, type GuardContext } from './guard';
import { createRunToken } from './token';

export interface ListenOptions extends Pick<AppOptions, 'changes' | 'run' | 'heartbeatMs'> {
  /** The repository root: the viewer's projects live in `projects/` under it, and the token file in `.diorama/`. */
  root: string;
  /** The port to listen on; 0 takes a free one. */
  port: number;
}

export interface RunningServer {
  server: Server;
  port: number;
  /** The file that holds this server's token (never the token itself: it is read from the file, not printed). */
  tokenFile: string;
  /** Stops listening, ends the open event streams and removes the token file. */
  close(): Promise<void>;
}

/** Starts the guarded API on `127.0.0.1:<port>`. */
export function listen({ root, port, ...options }: ListenOptions): Promise<RunningServer> {
  let context: GuardContext | null = null;
  const app = createApp({ root, ...options, guard: guard(() => context) });
  return new Promise((resolveListen, rejectListen) => {
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, (info) => {
      const run = createRunToken(root, info.port);
      context = { port: info.port, token: run.token };
      resolveListen({
        server: server as Server,
        port: info.port,
        tokenFile: run.file,
        close: () =>
          new Promise<void>((done) => {
            run.dispose();
            server.close(() => done());
            (server as Server).closeAllConnections?.();
          }),
      });
    });
    server.once('error', rejectListen);
  });
}
