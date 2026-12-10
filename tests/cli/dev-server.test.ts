import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serverOn } from '../../apps/cli/dev-server';
import { tokenFile } from '../../apps/cli/api-token';

console.log('🧪 Checking how commands tell this checkout\'s dev server from anything else on its port...\n');

const TOKEN = 'a-token-only-this-checkout-can-read-0123456789';

/**
 * A local server on 127.0.0.1 (where the dev server listens) answering /__api/server with `body` (or plain HTML when there is
 * none), on a free port. With `token` it is a guarded server: it answers 401 unless the request carries it as a Bearer header.
 */
async function serve(body: unknown, token?: string): Promise<{ port: number; server: Server; urls: string[] }> {
  const urls: string[] = [];
  const server = createServer((req, res) => {
    urls.push(req.url ?? '');
    if (body !== undefined && req.url === '/__api/server') {
      if (token && req.headers.authorization !== `Bearer ${token}`) {
        res.statusCode = 401;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(body));
    } else {
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><title>something else</title>');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { port: (server.address() as AddressInfo).port, server, urls };
}

const close = (server: Server) => new Promise<void>((done) => server.close(() => done()));

// This checkout, in miniature: the folder a command runs in, where the servers' token files are written.
const root = mkdtempSync(join(tmpdir(), 'diorama-dev-server-'));
const keep = (port: number, token: string) => {
  mkdirSync(join(root, '.diorama'), { recursive: true });
  writeFileSync(tokenFile(root, port), `${token}\n`);
};

const ours = await serve({ app: 'diorama', root }, TOKEN);
const guardedOther = await serve({ app: 'diorama', root: '/somewhere/else/diorama' }, 'a-token-of-the-other-checkout');
const olderOther = await serve({ app: 'diorama', root: '/somewhere/else/diorama' });
const otherProgram = await serve(undefined);
keep(ours.port, TOKEN);
try {
  assert.deepEqual(await serverOn(ours.port, root), { kind: 'ours' }, 'this checkout\'s server is reused, with its token');
  assert.ok(ours.urls.every((url) => !url.includes(TOKEN)), 'the token travels in a header, never in a URL');
  assert.deepEqual(await serverOn(guardedOther.port, root), { kind: 'other' }, 'a guarded server whose token this checkout does not hold cannot be read: it is not reused');
  assert.deepEqual(await serverOn(olderOther.port, root), { kind: 'diorama', root: '/somewhere/else/diorama' }, 'an older server of another checkout (no guard) is told apart, with its folder');
  assert.deepEqual(await serverOn(otherProgram.port, root), { kind: 'other' }, 'a page server that is not Diorama is "other"');
  keep(ours.port, 'a-stale-token-of-a-server-that-stopped');
  assert.deepEqual(await serverOn(ours.port, root), { kind: 'other' }, 'a token file that no longer opens the server is not "ours"');
} finally {
  await Promise.all([close(ours.server), close(guardedOther.server), close(olderOther.server), close(otherProgram.server)]);
}
assert.deepEqual(await serverOn(ours.port, root), { kind: 'none' }, 'nothing listening is "none", with or without a token file');
rmSync(tokenFile(root, ours.port));
assert.deepEqual(await serverOn(ours.port, root), { kind: 'none' }, 'nothing listening and no token file is "none" too');
rmSync(root, { recursive: true, force: true });

console.log('✅ dev server identity checks passed');
