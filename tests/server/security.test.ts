import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../../apps/server/src/app';
import { allowedHosts, checkRequest, guard } from '../../apps/server/src/guard';
import { listen } from '../../apps/server/src/listen';
import { cookieName, createRunToken, readRunToken, tokenFile } from '../../apps/cli/api-token';

console.log('🧪 Checking the local API guard ...\n');

const REPO = resolve('.');
const isWindows = process.platform === 'win32';

/** A port nothing listens on right now. */
const freePort = () =>
  new Promise<number>((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A raw request to 127.0.0.1, with the Host (and any header) the test names: fetch would not let a test lie about them. */
const send = (port: number, path: string, headers: Record<string, string> = {}, method = 'GET', address = '127.0.0.1') =>
  new Promise<Reply>((done, fail) => {
    const req = request({ host: address, port, path, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8').on('data', (chunk: string) => { body += chunk; });
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.setTimeout(5000, () => req.destroy(new Error('timed out')));
    req.end();
  });

const root = mkdtempSync(join(tmpdir(), 'diorama-security-'));
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

try {
  // ---- The decision itself (checkRequest): Host, then Origin, then the token ----
  {
    const ctx = { port: 5173, token: 'right-token-right-token-right-token-0' };
    const base = { host: '127.0.0.1:5173', path: '/__api/projects', authorization: `Bearer ${ctx.token}` };
    assert.deepEqual(allowedHosts(5173), ['127.0.0.1:5173', 'localhost:5173'], 'exactly the two loopback names of the server\'s own port');
    assert.deepEqual(checkRequest(base, ctx), { ok: true });
    assert.deepEqual(checkRequest({ ...base, host: 'localhost:5173' }, ctx), { ok: true });
    for (const host of [undefined, '', 'evil.example', 'evil.example:5173', '127.0.0.1', '127.0.0.1:5174', 'localhost.evil.example:5173', '127.0.0.1:5173.evil.example', '[::1]:5173', '0.0.0.0:5173']) {
      assert.deepEqual(checkRequest({ ...base, host }, ctx), { ok: false, status: 403, code: 'host' }, `Host ${JSON.stringify(host)} is refused`);
    }
    for (const origin of ['http://evil.example', 'http://127.0.0.1:5174', 'https://127.0.0.1:5173', 'http://127.0.0.1', 'null', '', 'http://127.0.0.1:5173.evil.example']) {
      assert.deepEqual(checkRequest({ ...base, origin }, ctx), { ok: false, status: 403, code: 'origin' }, `Origin ${JSON.stringify(origin)} is refused`);
    }
    assert.deepEqual(checkRequest({ ...base, origin: 'http://127.0.0.1:5173' }, ctx), { ok: true });
    assert.deepEqual(checkRequest({ ...base, origin: 'http://localhost:5173' }, ctx), { ok: true });
    assert.deepEqual(checkRequest({ ...base, host: 'evil.example', origin: 'http://evil.example' }, ctx), { ok: false, status: 403, code: 'host' }, 'a refused Host never reaches the token');

    // The token travels in a Bearer header or in this server's cookie, nowhere else.
    const cookie = `other=1; ${cookieName(5173)}=${ctx.token}; theme=dark`;
    assert.deepEqual(checkRequest({ ...base, authorization: undefined, cookie }, ctx), { ok: true }, 'the cookie of this port');
    assert.deepEqual(checkRequest({ ...base, authorization: undefined, cookie: `${cookieName(5174)}=${ctx.token}` }, ctx), { ok: false, status: 401, code: 'token' }, 'the cookie of another port is no token');
    assert.deepEqual(checkRequest({ ...base, authorization: undefined }, ctx), { ok: false, status: 401, code: 'token' });
    assert.deepEqual(checkRequest({ ...base, authorization: `Bearer ${'x'.repeat(ctx.token.length)}` }, ctx), { ok: false, status: 401, code: 'token' }, 'a wrong token of the same length');
    assert.deepEqual(checkRequest({ ...base, authorization: 'Bearer short' }, ctx), { ok: false, status: 401, code: 'token' }, 'a wrong token of another length');
    assert.deepEqual(checkRequest({ ...base, authorization: ctx.token }, ctx), { ok: false, status: 401, code: 'token' }, 'a bare token is not a Bearer header');
    assert.deepEqual(checkRequest({ ...base, authorization: `Basic ${ctx.token}` }, ctx), { ok: false, status: 401, code: 'token' });

    // Only the API asks for the token; the pages and Vite's own files need the Host and Origin to be right.
    assert.deepEqual(checkRequest({ host: '127.0.0.1:5173', path: '/viewer/' }, ctx), { ok: true });
    // A path that spells the API another way is still the API (the router decodes it).
    for (const path of ['/__api', '/__api/', '/__api/server', '/__api/server.json', '/%5F%5Fapi/projects', '/%5f%5fapi/projects', '/__api/projects%zz', '/__api/events?token=' + ctx.token, '/__api/jobs#x']) {
      assert.deepEqual(checkRequest({ host: '127.0.0.1:5173', path }, ctx), { ok: false, status: 401, code: 'token' }, `${path} wants the token`);
    }
  }

  // ---- Tests 1-4: the Hono app with the guard, with explicit Host headers ----
  {
    const port = 5199;
    const token = 'a'.repeat(43);
    const app = createApp({ root, guard: guard({ port, token }) });
    const get = (path: string, headers: Record<string, string>) => app.request(`http://127.0.0.1:${port}${path}`, { headers });
    const host = { host: `127.0.0.1:${port}` };

    // Test 1: another Host is 403 (DNS rebinding), the right Host with the token is 200.
    const rebinding = await get('/__api/projects', { host: 'evil.example', ...bearer(token) });
    assert.equal(rebinding.status, 403, 'Host: evil.example is refused even with the right token');
    assert.deepEqual(await rebinding.json(), { error: 'forbidden' }, 'the answer does not say which header failed');
    assert.equal((await get('/__api/projects', { ...host, ...bearer(token) })).status, 200);
    assert.equal((await get('/__api/projects', { host: `localhost:${port}`, ...bearer(token) })).status, 200, 'localhost is the same machine');
    assert.equal((await get('/__api/projects', bearer(token))).status, 403, 'a request with no Host at all is refused');

    // Test 2: Origin, then the token.
    assert.equal((await get('/__api/projects', { ...host, origin: 'http://evil.example', ...bearer(token) })).status, 403, 'a foreign Origin is refused');
    assert.equal((await get('/__api/projects', { ...host, origin: `http://127.0.0.1:${port}`, ...bearer(token) })).status, 200);
    const noToken = await get('/__api/projects', { ...host, origin: `http://127.0.0.1:${port}` });
    assert.equal(noToken.status, 401, 'right Host and Origin, no token');
    assert.deepEqual(await noToken.json(), { error: 'unauthorized' });
    assert.equal((await get('/__api/projects', { ...host, ...bearer('b'.repeat(token.length)) })).status, 401, 'a wrong token of the same length');
    assert.equal((await get('/__api/projects', { ...host, cookie: `${cookieName(port)}=${token}` })).status, 200, 'the cookie is a way in too');
    const posted = await app.request(`http://127.0.0.1:${port}/__api/jobs`, { method: 'POST', headers: { ...host, origin: 'http://evil.example', 'content-type': 'application/json', ...bearer(token) }, body: '{}' });
    assert.equal(posted.status, 403, 'a cross-site POST of a job is refused');

    // Test 3: the token is never read from a URL.
    assert.equal((await get(`/__api/projects?token=${token}`, host)).status, 401, '?token= is ignored');
    assert.equal((await get(`/__api/projects?access_token=${token}&${cookieName(port)}=${token}`, host)).status, 401, 'no query parameter is a token');

    // Test 4: the identity route and the event stream want the token as well.
    assert.equal((await get('/__api/server', host)).status, 401, '/__api/server is behind the token');
    assert.equal((await get('/__api/events', host)).status, 401, 'the event stream is behind the token');
    assert.equal((await get('/__api/events', { host: 'evil.example' })).status, 403, 'and behind the Host check');
    assert.equal((await get('/__api/jobs', host)).status, 401);
    assert.equal((await get('/%5F%5Fapi/projects', host)).status, 401, 'an encoded spelling of the route is no way round');
    const identity = await get('/__api/server', { ...host, ...bearer(token) });
    assert.equal(identity.status, 200);
    assert.deepEqual(await identity.json(), { app: 'diorama', root });
    // A page of this server's needs no token, but the Host is checked on it as on everything.
    assert.equal((await get('/viewer/', { host: 'evil.example' })).status, 403, 'a page answers 403 to a foreign Host');
  }

  // ---- Test 5: the standalone server binds 127.0.0.1 and keeps a 0600 token file while it runs ----
  {
    const port = await freePort();
    const running = await listen({ root, port });
    try {
      const address = running.server.address() as { address: string; port: number };
      assert.equal(address.address, '127.0.0.1', 'bound to 127.0.0.1, not localhost and not every interface');
      assert.equal(address.port, port);
      const file = tokenFile(root, port);
      assert.equal(running.tokenFile, file);
      assert.ok(existsSync(file), 'the token file exists while it runs');
      if (!isWindows) assert.equal(statSync(file).mode & 0o777, 0o600, 'the token file is 0600');
      const token = readRunToken(root, port);
      assert.ok(token && token.length >= 43, 'the token is 32 random bytes in base64url');
      assert.match(token, /^[A-Za-z0-9_-]+$/);

      assert.equal((await send(port, '/__api/projects', { host: 'evil.example', ...bearer(token) })).status, 403, 'rebinding refused on the wire');
      assert.equal((await send(port, '/__api/projects', { host: `127.0.0.1:${port}` })).status, 401);
      assert.equal((await send(port, `/__api/projects?token=${token}`, { host: `127.0.0.1:${port}` })).status, 401, 'the token in a URL is ignored on the wire');
      assert.equal((await send(port, '/__api/projects', { host: `127.0.0.1:${port}`, ...bearer(token) })).status, 200);
      assert.equal((await send(port, '/__api/events', { host: `127.0.0.1:${port}` })).status, 401);
      await assert.rejects(send(port, '/__api/projects', { host: `localhost:${port}`, ...bearer(token) }, 'GET', '::1'), 'nothing listens on ::1');
    } finally {
      await running.close();
    }
    assert.ok(!existsSync(tokenFile(root, port)), 'the token file is gone once the server is closed');
    assert.equal(readRunToken(root, port), null);
  }

  // ---- Test 6: two servers, two files, two tokens, two cookie names; written whole, removed by their owner ----
  {
    const [one, two] = [await freePort(), await freePort()];
    const first = createRunToken(root, one);
    const second = createRunToken(root, two);
    try {
      assert.notEqual(first.file, second.file);
      assert.notEqual(first.token, second.token);
      assert.equal(first.cookieName, `diorama_api_${one}`);
      assert.equal(second.cookieName, `diorama_api_${two}`);
      assert.equal(readRunToken(root, one), first.token);
      assert.equal(readRunToken(root, two), second.token);
      assert.deepEqual(readdirSync(join(root, '.diorama')).filter((name) => name.endsWith('.tmp')), [], 'no temporary file is left behind the rename');
      if (!isWindows) assert.equal(statSync(join(root, '.diorama')).mode & 0o077, 0, 'the folder is private too');
      // A second server on the same port takes the file over; the first one's close must not delete it.
      const taker = createRunToken(root, one);
      first.dispose();
      assert.equal(readRunToken(root, one), taker.token, 'the file of a newer server stays when an older one stops');
      taker.dispose();
    } finally {
      first.dispose();
      second.dispose();
    }
    assert.equal(readRunToken(root, one), null);
    assert.equal(readRunToken(root, two), null);
  }

  // Disposing leaves no handler on the process (the signal handlers would stop Ctrl+C otherwise).
  {
    const before = ['exit', 'SIGINT', 'SIGTERM'].map((name) => process.listenerCount(name));
    const made = createRunToken(root, await freePort());
    made.dispose();
    assert.deepEqual(['exit', 'SIGINT', 'SIGTERM'].map((name) => process.listenerCount(name)), before, 'dispose removes the handlers it added');
  }

  // ---- The real command: bound to 127.0.0.1, never prints the token, removes its file on SIGTERM ----
  {
    const port = await freePort();
    const file = tokenFile(REPO, port);
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/main.ts', '--port', String(port)], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { output += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { output += chunk; });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) => child.on('close', (code, signal) => done({ code, signal })));
    try {
      for (let i = 0; i < 200 && !output.includes('diorama api on'); i++) await new Promise((r) => setTimeout(r, 50));
      assert.ok(output.includes(`diorama api on http://127.0.0.1:${port}`), `the server says where it listens (output: ${output.trim()})`);
      assert.ok(output.includes(`.diorama/api-${port}.token`), 'and where its token is');
      const token = readRunToken(REPO, port);
      assert.ok(token, 'the token file is written');
      assert.equal((await send(port, '/__api/server', { host: `127.0.0.1:${port}`, ...bearer(token) })).status, 200);
      assert.equal((await send(port, '/__api/server', { host: `127.0.0.1:${port}`, origin: 'http://evil.example', ...bearer(token) })).status, 403);
      assert.ok(!output.includes(token), 'the token is not in the server\'s output');
      child.kill('SIGTERM');
      const end = await exited;
      assert.equal(end.signal, 'SIGTERM', `SIGTERM still stops the server (code ${end.code})`);
      assert.ok(!output.includes(token), 'the token is not in the output after stopping either');
      assert.ok(!existsSync(file), 'the token file is removed when the server is stopped');
    } finally {
      child.kill('SIGKILL');
      rmSync(file, { force: true });
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('✅ security checks passed');
