/**
 * `npm run server` runs the API alone: the same Hono app the `diorama-api` plugin mounts inside the
 * dev server (apps/server/src/app.ts, vite.config.ts), without the viewer's pages. Local only: it listens on
 * `127.0.0.1`, port 5180 unless `--port <n>` says another, and every request passes the guard (Host, Origin and the
 * per-run token, apps/server/src/guard.ts). It has no pages to hand the token to: scripts read it from
 * `.diorama/api-<port>.token` and send it as `Authorization: Bearer`. Its events follow projects/ through `fs.watch`.
 */

import { existsSync, watch } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { ChangeSource } from './events';
import { listen } from './listen';

const USAGE = 'Usage: npm run server -- [--port <n>]';
const args = process.argv.slice(2);
let port = 5180;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--help' || arg === '-h') {
    console.log(USAGE);
    process.exit(0);
  }
  if (arg === '--port') port = Number(args[++i]);
  else if (arg.startsWith('--port=')) port = Number(arg.slice('--port='.length));
  else {
    // An option it does not take is refused, never ignored (--prot 5181 would serve on 5180).
    console.error(`${arg} is not an option of npm run server. ${USAGE}`);
    process.exit(1);
  }
}
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(USAGE);
  process.exit(1);
}

const root = resolve('.');
const projects = join(root, 'projects');
// fs.watch names a path relative to the folder it watches, and says only that something there changed.
const changes: ChangeSource = (listener) => {
  if (!existsSync(projects)) return () => {};
  const watcher = watch(projects, { recursive: true }, (_event, name) => {
    if (name) listener(join(projects, name.toString()));
  });
  return () => watcher.close();
};

try {
  const running = await listen({ root, port, changes });
  // The token itself is never printed: it is in the file.
  console.log(`diorama api on http://127.0.0.1:${running.port} (token in ${relative(root, running.tokenFile).split(sep).join('/')})`);
} catch (err) {
  console.error(`could not listen on 127.0.0.1:${port}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
