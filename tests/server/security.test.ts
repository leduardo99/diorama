import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../../apps/server/src/app';
import { allowedHosts, checkRequest, guard } from '../../apps/server/src/guard';
import { listen } from '../../apps/server/src/listen';
import { cookieName, createRunToken, readRunToken, tokenFile } from '../../apps/cli/api-token';
import { serverOn } from '../../apps/cli/dev-server';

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

    // Test 6: the preview route (D-45) is behind the same guard, and its ids are no way to a file.
    const preview = '/__api/preview?project=demo&sheet=props/crate';
    assert.equal((await get(preview, host)).status, 401, 'the preview route wants the token');
    assert.equal((await get(preview, { ...host, origin: `http://127.0.0.1:${port}` })).status, 401, 'also from the viewer\'s own origin');
    assert.equal((await get(preview, { host: 'evil.example', ...bearer(token) })).status, 403, 'a foreign Host is refused');
    assert.equal((await get(preview, { ...host, origin: 'http://evil.example', ...bearer(token) })).status, 403, 'a foreign Origin is refused: another site cannot read a sheet');
    assert.equal((await get(`${preview}&token=${token}`, host)).status, 401, 'the token is never read from the URL');
    assert.equal((await get(preview.replace('/__api', '/%5F%5Fapi'), host)).status, 401, 'an encoded spelling is no way round');
    // With the token the request reaches the route, which answers by ids: a project it does not have, a path that leaves `sheets/`,
    // an id that is not a name: 400, never a file.
    const cookie = { ...host, cookie: `${cookieName(port)}=${token}` };
    // A project that exists, so each refusal below is the sheet's id check and not "no such project".
    mkdirSync(join(root, 'projects/demo/sheets/props'), { recursive: true });
    writeFileSync(join(root, 'projects/demo/sheets/props/crate.ts'), 'export default {};\n');
    for (const [path, code] of [
      ['/__api/preview?project=demo&sheet=../../package.json', 'workspace.bad-path'],
      ['/__api/preview?project=demo&sheet=props/../../../package.json', 'workspace.bad-path'],
      ['/__api/preview?project=demo&sheet=/etc/passwd', 'workspace.bad-path'],
      ['/__api/preview?project=demo&sheet=props%2F..%2F..%2Fpackage.json', 'workspace.bad-path'],
      ['/__api/preview?project=demo&sheet=props\\crate', 'workspace.bad-path'],
      ['/__api/preview?project=..&sheet=props/crate', 'workspace.bad-id'],
      ['/__api/preview?project=../demo&sheet=props/crate', 'workspace.bad-id'],
      ['/__api/preview?project=nope&sheet=props/crate', 'workspace.bad-id'],
      ['/__api/preview?project=demo&sheet=props/crate&page=-1', 'schema.invalid-value'],
      ['/__api/preview?project=demo&sheet=props/crate&file=../../package.json', 'schema.unknown-key'],
      ['/__api/preview', 'schema.missing'],
    ] as const) {
      const refused = await get(path, cookie);
      const body = (await refused.json()) as { ok: boolean; code?: string };
      assert.equal(refused.status, 400, `${path} is refused by id`);
      assert.equal(body.ok, false);
      assert.equal(body.code, code, `${path} is refused as ${code}`);
    }
    assert.equal((await app.request(`http://127.0.0.1:${port}${preview}`, { method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: '{}' })).status, 405, 'the route only reads');

    // Test 6b: the palette upload (D-28) is behind the same guard, and a refused file leaves nothing in the store.
    const upload = `http://127.0.0.1:${port}/__api/palette-upload`;
    const body = JSON.stringify({ name: 'c.hex', content: Buffer.from('101018\n').toString('base64') });
    const json = { 'content-type': 'application/json' };
    assert.equal((await app.request(upload, { method: 'POST', headers: { ...host, ...json }, body })).status, 401, 'the upload wants the token');
    assert.equal((await app.request(upload, { method: 'POST', headers: { host: 'evil.example', ...json, ...bearer(token) }, body })).status, 403, 'a foreign Host is refused');
    assert.equal((await app.request(upload, { method: 'POST', headers: { ...host, origin: 'http://evil.example', ...json, ...bearer(token) }, body })).status, 403, 'a foreign Origin is refused: another site cannot fill the store');
    assert.equal(existsSync(join(root, '.diorama', 'uploads')), false, 'a refused request stored nothing');
    assert.equal((await app.request(upload, { method: 'POST', headers: { ...cookie, ...json }, body })).status, 200, 'with the token it is stored');
    // The state folder is the token writer's to make (mode 0700, Test 5): this in-process app made it with the default mode.
    rmSync(join(root, '.diorama'), { recursive: true, force: true });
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

  // ---- The dev server of vite.config.ts: the guard is its first middleware, whatever the route ----
  {
    const { createLogger, createServer: createVite } = await import('vite');
    const cacheDir = mkdtempSync(join(tmpdir(), 'diorama-security-vite-'));
    const logged: string[] = [];
    const logger = createLogger('info');
    for (const level of ['info', 'warn', 'warnOnce', 'error'] as const) logger[level] = (message: string) => { logged.push(message); };
    logger.clearScreen = () => {};
    // The dev server's own output (the logger above and any direct write) is kept, to prove the token is nowhere in it.
    const written: string[] = [];
    const [out, err] = [process.stdout.write.bind(process.stdout), process.stderr.write.bind(process.stderr)];
    const spy = (write: typeof process.stdout.write): typeof process.stdout.write => ((chunk: unknown, ...rest: unknown[]) => { written.push(String(chunk)); return (write as (...a: unknown[]) => boolean)(chunk, ...rest); }) as typeof process.stdout.write;
    process.stdout.write = spy(out);
    process.stderr.write = spy(err);
    const html = { accept: 'text/html,application/xhtml+xml' };
    // The first bytes of the answer are enough: an event stream never ends.
    const statusOf = (port: number, path: string, headers: Record<string, string>) =>
      new Promise<number>((done, fail) => {
        const req = request({ host: '127.0.0.1', port, path, headers }, (res) => { done(res.statusCode ?? 0); req.destroy(); });
        req.on('error', (e: NodeJS.ErrnoException) => (e.code === 'ECONNRESET' ? undefined : fail(e)));
        req.setTimeout(10000, () => req.destroy(new Error('timed out')));
        req.end();
      });

    let seenToken = '';
    const port = await freePort();
    const vite = await createVite({ root: REPO, cacheDir, customLogger: logger, server: { port, strictPort: true, hmr: false, watch: null } });
    try {
      await vite.listen();
      const address = vite.httpServer?.address() as { address: string; port: number };
      assert.equal(address.address, '127.0.0.1', 'the dev server is bound to 127.0.0.1');
      assert.equal(address.port, port);
      assert.notEqual(vite.config.server.allowedHosts, true, 'Vite\'s own host check stays on (never allowedHosts: true)');
      assert.equal(vite.config.server.host, '127.0.0.1');
      const file = tokenFile(REPO, port);
      assert.ok(existsSync(file), 'the token file is written when the server listens');
      if (!isWindows) assert.equal(statSync(file).mode & 0o777, 0o600);
      const token = readRunToken(REPO, port)!;
      seenToken = token;
      const host = { host: `127.0.0.1:${port}` };

      // A foreign Host is refused on the pages, on Vite's own files, on the API and on the event stream.
      for (const path of ['/', '/viewer/', '/viewer/p/demo', '/@vite/client', '/apps/viewer/src/main.tsx', '/__api/projects', '/__api/server', '/__api/events', '/__api/jobs', '/__api/preview?project=demo&sheet=props/crate', '/packages/phaser/demo']) {
        for (const evil of ['evil.example', `evil.example:${port}`, `localhost.evil.example:${port}`, `127.0.0.1:${port + 1}`]) {
          const reply = await send(port, path, { host: evil, ...html, ...bearer(token) });
          assert.equal(reply.status, 403, `Host ${evil} on ${path} is refused (DNS rebinding)`);
          assert.ok(!reply.headers['set-cookie'], 'a refused request is given no cookie');
        }
      }
      assert.equal(await statusOf(port, '/__api/events', { host: 'evil.example', ...bearer(token) }), 403, 'the event stream refuses a foreign Host');
      // A foreign Origin is refused everywhere too.
      for (const path of ['/viewer/', '/@vite/client', '/__api/projects']) {
        assert.equal((await send(port, path, { ...host, origin: 'http://evil.example', ...html, ...bearer(token) })).status, 403, `a foreign Origin on ${path}`);
      }

      // The page: allowed Host, no token needed, and the cookie comes with it.
      const page = await send(port, '/viewer/', { ...host, ...html });
      assert.equal(page.status, 200, `the viewer's page loads (${page.body.slice(0, 120)})`);
      const cookies = [page.headers['set-cookie'] ?? []].flat();
      assert.equal(cookies.length, 1, 'one cookie');
      assert.equal(cookies[0], `diorama_api_${port}=${token}; HttpOnly; SameSite=Strict; Path=/__api`, 'HttpOnly, SameSite=Strict, only for the API\'s paths');
      assert.ok((await send(port, '/', { ...host, ...html })).headers['set-cookie'], 'the redirect page gives it too');
      assert.ok(!(await send(port, '/@vite/client', host)).headers['set-cookie'], 'a script is given no cookie');
      const cookie = `diorama_api_${port}=${token}`;

      // The API: the token is a cookie or a Bearer header, never a URL.
      assert.equal((await send(port, '/__api/projects', host)).status, 401, 'no token');
      assert.equal((await send(port, `/__api/projects?token=${token}`, host)).status, 401, 'the token in a URL is ignored');
      assert.equal((await send(port, '/__api/projects', { ...host, cookie })).status, 200, 'the cookie');
      assert.equal((await send(port, '/__api/projects', { ...host, ...bearer(token) })).status, 200, 'the token file\'s token as a Bearer header');
      assert.equal((await send(port, '/__api/projects', { ...host, cookie: `diorama_api_${port + 1}=${token}` })).status, 401, 'the cookie of another port');
      assert.equal((await send(port, '/__api/server', { ...host, cookie })).status, 200);
      assert.equal((await send(port, '/__api/server', host)).status, 401, '/__api/server is behind the token');
      assert.equal((await send(port, '/__api/preview?project=demo&sheet=props/crate', host)).status, 401, 'the preview route is behind the token on the dev server too');
      assert.equal((await send(port, '/__api/preview?project=demo&sheet=props/crate', { ...host, origin: 'http://evil.example', cookie })).status, 403, 'and refuses a foreign Origin');
      assert.equal((await send(port, '/__api/preview?project=demo&sheet=../../package.json', { ...host, cookie })).status, 400, 'a traversal with the token is an id error, not a file');
      assert.equal((await send(port, '/__api/jobs', { ...host, origin: 'http://evil.example', cookie }, 'POST')).status, 403, 'a cross-site POST of a job is refused even with the cookie');
      assert.equal(await statusOf(port, '/__api/events', host), 401, 'the event stream wants the token');
      assert.equal(await statusOf(port, '/__api/events', { ...host, cookie }), 200, 'and opens with the cookie, as EventSource sends it');
      assert.equal(await statusOf(port, '/__api/events', { host: `localhost:${port}`, origin: `http://localhost:${port}`, cookie }), 200, 'localhost is the same server');
      assert.ok(!(await send(port, '/__api/projects', { ...host, cookie, ...html })).headers['set-cookie'], 'an API answer sets no cookie');

      // A command reuses the running server through the token file (the exporter and `npm run game` do).
      assert.deepEqual(await serverOn(port, REPO), { kind: 'ours' }, 'serverOn reads the token file and finds this checkout\'s server');
      assert.equal((await serverOn(port, tmpdir())).kind, 'other', 'with no token file of its own, a guarded server is not readable');

      // The exporter's own dev server (mode export) mounts no API and writes no token.
      const exportPort = await freePort();
      const exporter = await createVite({ root: REPO, mode: 'export', cacheDir, customLogger: logger, server: { port: exportPort, host: '127.0.0.1', strictPort: true, hmr: false, watch: null } });
      try {
        await exporter.listen();
        assert.ok(!existsSync(tokenFile(REPO, exportPort)), 'mode export writes no token file');
        const api = await send(exportPort, '/__api/projects', { host: `127.0.0.1:${exportPort}`, accept: 'application/json', ...bearer(token) });
        assert.equal(api.status, 404, 'mode export answers 404 on the API');
        assert.ok(!api.body.includes('"name"'), 'and serves no catalog');
        assert.equal((await send(exportPort, '/@vite/client', { host: 'evil.example' })).status, 403, 'Vite\'s own host check still refuses a foreign Host there');
      } finally {
        await exporter.close();
      }
    } finally {
      process.stdout.write = out;
      process.stderr.write = err;
      await vite.close();
      rmSync(cacheDir, { recursive: true, force: true });
    }
    assert.ok(!existsSync(tokenFile(REPO, port)), 'the token file is gone once the dev server is closed');
    const everything = [...logged, ...written].join('\n');
    assert.ok(seenToken.length >= 43, 'the dev server\'s token was read');
    assert.ok(!everything.includes(seenToken), 'the token is nowhere in the dev server\'s output');
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('✅ security checks passed');
