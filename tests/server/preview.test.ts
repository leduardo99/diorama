import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp, type CommandResult, type CommandRunner } from '../../apps/server/src/app';
import { workspaceSourceReader, workspaceCacheStore } from '../../apps/server/src/preview';
import { SERVER_POLICY, createWorkspace, type Workspace } from '../../apps/server/src/workspace';
import { chromiumBackend } from '../../apps/cli/render/backends/chromium';
import { pixelBackend } from '../../apps/cli/render/backends/pixel';
import { createRenderCache } from '../../apps/cli/render/cache';
import { engineHash } from '../../apps/cli/render/engine-hash';
import { createKeyer } from '../../apps/cli/render/key';
import { createLockStamp } from '../../apps/cli/render/lock-hash';
import { nodeCacheStore, nodeSourceReader } from '../../apps/cli/render/node-store';
import { renderSheet } from '../../apps/cli/render/render-sheet';
import { PLAYWRIGHT_MANIFEST, backendVersion } from '../../apps/cli/render/versions';

console.log('🧪 Checking the preview route: sheet images from the render cache, through the workspace ...\n');

const REPO = resolve('.');
// The pixel crate imports `@diorama/pixel`, which only resolves under the repository: the project is a copy of the fixture in
// `projects/` (the server shows `projects/` alone), removed when the test ends. Its exports are not versioned.
const name = `zz-preview-${process.pid}`;
const rel = `projects/${name}`;
const dir = resolve(REPO, rel);
const SHEET = 'props/crate';
const PREVIEW = `/__api/preview?project=${name}&sheet=${SHEET}`;

// What the server's workspace was asked to open, so a refused request can be shown to have read nothing.
const touched: string[] = [];
const watched = (ws: Workspace): Workspace =>
  new Proxy(ws, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (typeof args[0] === 'string') touched.push(`${String(prop)}:${args[0]}`);
        return value.apply(target, args);
      };
    },
  });

// The export command is injected: the preview only has to ask for it. `finish` ends the job the runner is holding.
const calls: string[][] = [];
let finish: (result: CommandResult) => void = () => {};
const run: CommandRunner = (args) => {
  calls.push(args);
  return new Promise<CommandResult>((done) => (finish = done));
};

/** Waits until the queue has started `n` commands. */
const untilCalled = async (n: number) => {
  for (let i = 0; i < 200 && calls.length < n; i++) await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, n, `the export was to run (${calls.length} of ${n})`);
};

const lockFile = resolve(dir, 'style.lock.json');
const setToken = (token: string, from: string, to: string) => {
  const text = readFileSync(lockFile, 'utf8');
  assert.ok(text.includes(`"${token}": "${from}"`), `the lock has ${token} ${from}`);
  writeFileSync(lockFile, text.replace(`"${token}": "${from}"`, `"${token}": "${to}"`));
};

try {
  mkdirSync(resolve(REPO, 'projects'), { recursive: true });
  cpSync(resolve(REPO, 'tests/fixtures/pixel'), dir, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) });

  // The cache is filled the way an export fills it: renderSheet, the node store, the keyer of the exporter. No browser is needed.
  const sources = nodeSourceReader(REPO);
  const backend = pixelBackend({ rootDir: REPO });
  const session = await backend.open({ dir: rel, name });
  const caching = {
    cache: createRenderCache(nodeCacheStore(dir)),
    keyer: createKeyer({ read: sources.read, list: sources.list, projectDir: rel, backend: { id: backend.id, version: await backend.version() } }),
  };
  const request = { project: name, sheet: `${SHEET}.ts`, options: { mockup: false, trim: false, noJson: false } };
  const rendered = await renderSheet(session, request, caching, createLockStamp(sources.read, sources.list, rel));
  await session.close();
  await backend.close();
  assert.equal(rendered.cached, undefined, 'the setup drew the crate');
  assert.equal(rendered.pages.length, 1);

  const app = createApp({ root: REPO, run, workspace: watched(createWorkspace(REPO, SERVER_POLICY)) });

  // Test 1: a cached sheet is answered with the bytes renderSheet stored, as an image that cannot be sniffed as anything else.
  {
    const res = await app.request(PREVIEW);
    assert.equal(res.status, 200, 'a sheet in the cache is a 200');
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-cache', 'the image is asked for again, never kept stale');
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(rendered.pages[0]), 'the bytes are the ones the export would write');
    assert.equal(calls.length, 0, 'a hit queues nothing');
    // The cache-buster the viewer adds and the first page spelled out change nothing.
    const again = await app.request(`${PREVIEW}.ts&page=0&v=123-456`);
    assert.equal(again.status, 200);
    assert.ok(Buffer.from(await again.arrayBuffer()).equals(rendered.pages[0]));
    // A request for a second page of a one-page sheet is a 400, found only after the entry is.
    const page = await app.request(`${PREVIEW}&page=7`);
    assert.equal(page.status, 400);
    assert.equal(((await page.json()) as { code: string }).code, 'preview.bad-page');
  }

  // Test 2: an edit the sheet does not read keeps the answer; one it reads (or its code) turns it into a queued export, once.
  {
    setToken('skin.3', '#e8cbb1', '#e8cbb2');
    const unread = await app.request(PREVIEW);
    assert.equal(unread.status, 200, 'a lock token the crate does not read keeps the preview current, as it keeps the export');
    assert.ok(Buffer.from(await unread.arrayBuffer()).equals(rendered.pages[0]));
    assert.equal(calls.length, 0);

    setToken('amber.1', '#c07b08', '#c07b09');
    const miss = await app.request(PREVIEW);
    assert.equal(miss.status, 202, 'a token the crate reads makes the cached image stale');
    assert.equal(miss.headers.get('cache-control'), 'no-store');
    const first = ((await miss.json()) as { job: { id: string; command: string; project: string; subpaths: string[] } }).job;
    assert.deepEqual([first.command, first.project, first.subpaths], ['export', name, [SHEET]], 'the job exports that one sheet');
    await untilCalled(1);
    assert.deepEqual(calls[0], ['apps/cli/export.ts', rel, SHEET, '--progress'], 'the existing export command, for one sheet');
    const second = await app.request(PREVIEW);
    assert.equal(second.status, 202);
    assert.equal(((await second.json()) as { job: { id: string } }).job.id, first.id, 'a second request is answered by the job already running');
    assert.equal(calls.length, 1, 'one export per sheet however many previews ask');

    // Putting the token back finds the entry again: nothing was thrown away.
    setToken('amber.1', '#c07b09', '#c07b08');
    assert.equal((await app.request(PREVIEW)).status, 200);

    // The export ends; a later edit of the sheet's own code starts another.
    finish({ ok: true, output: 'done' });
    for (let i = 0; i < 200 && ((await (await app.request(`/__api/jobs/${first.id}`)).json()) as { state: string }).state !== 'succeeded'; i++) await new Promise((r) => setImmediate(r));
    const crate = resolve(dir, 'src/crate.ts');
    writeFileSync(crate, `${readFileSync(crate, 'utf8')}\n// edited\n`);
    const code = await app.request(PREVIEW);
    assert.equal(code.status, 202, 'an edit of the sheet\'s code is a miss');
    assert.notEqual(((await code.json()) as { job: { id: string } }).job.id, first.id, 'a new job, the first one is over');
    await untilCalled(2);
    finish({ ok: true, output: 'done' });
  }

  // Test 3: what is not an id of a project and a sheet is refused before any file is read.
  {
    touched.length = 0;
    const refused: [string, number, string][] = [
      [`/__api/preview?project=${name}&sheet=../../package.json`, 400, 'workspace.bad-path'],
      [`/__api/preview?project=${name}&sheet=..%2F..%2Fpackage.json`, 400, 'workspace.bad-path'],
      [`/__api/preview?project=${name}&sheet=/etc/passwd`, 400, 'workspace.bad-path'],
      [`/__api/preview?project=${name}&sheet=..%2Fsrc%2Fcrate.ts`, 400, 'workspace.bad-path'],
      [`/__api/preview?project=${name}&sheet=props%5Ccrate`, 400, 'workspace.bad-path'],
      [`/__api/preview?project=..&sheet=${SHEET}`, 400, 'workspace.bad-id'],
      [`/__api/preview?project=${name}/..&sheet=${SHEET}`, 400, 'workspace.bad-id'],
      [`/__api/preview?project=.diorama&sheet=${SHEET}`, 400, 'workspace.bad-id'],
      [`/__api/preview?project=zz-no-such-project&sheet=${SHEET}`, 400, 'workspace.bad-id'],
      [`/__api/preview?project=${name}&sheet=props/none`, 400, 'workspace.not-found'],
      [`/__api/preview?project=${name}&sheet=${SHEET}&page=-1`, 400, 'schema.wrong-type'],
      [`/__api/preview?project=${name}&sheet=${SHEET}&page=1.5`, 400, 'schema.wrong-type'],
      [`/__api/preview?project=${name}&sheet=${SHEET}&sheet=props/other`, 400, 'schema.wrong-type'],
      [`/__api/preview?project=${name}&sheet=${SHEET}&path=../../package.json`, 400, 'schema.unknown-key'],
      [`/__api/preview?sheet=${SHEET}`, 400, 'schema.missing'],
      [`/__api/preview`, 400, 'schema.missing'],
    ];
    for (const [path, status, code] of refused) {
      const res = await app.request(path);
      const body = (await res.json()) as { ok: boolean; code: string };
      assert.equal(res.status, status, `${path} answers ${status}`);
      assert.equal(body.ok, false);
      assert.ok(body.code === code || (code === 'schema.wrong-type' && body.code.startsWith('schema.')), `${path} says ${code}, not ${body.code}`);
    }
    // Only the list of projects (`projectId`) and the one sheet path of the not-found case were looked at; no refused request opened a file.
    const opened = touched.filter((entry) => !/^(projectId:|exists:projects\/[^/]+\/sheets\/props\/none\.ts$)/.test(entry));
    assert.deepEqual(opened, [], 'a refused request reads no file');
    assert.equal(calls.length, 2, 'and queues no export');
    assert.equal((await app.request(PREVIEW, { method: 'POST' })).status, 405, 'the route only reads');
  }

  // Test 5: a cold cache (a grid of tiles, or the first look after the engine changed) queues ONE export for all the sheets that miss
  // together, not one process and one type check per sheet, and answers each of them with that job.
  {
    const names = ['c1', 'c2', 'c3', 'c4'];
    for (const sheet of names) writeFileSync(resolve(dir, `sheets/props/${sheet}.ts`), "export { crate as default } from '../../src/crate';\n");
    const before = calls.length;
    const answers = await Promise.all(names.map((sheet) => app.request(`/__api/preview?project=${name}&sheet=props/${sheet}`)));
    assert.deepEqual(answers.map((res) => res.status), [202, 202, 202, 202]);
    const jobs = await Promise.all(answers.map(async (res) => ((await res.json()) as { job: { id: string; subpaths: string[] } }).job));
    assert.equal(new Set(jobs.map((job) => job.id)).size, 1, 'one job answers them all');
    assert.deepEqual(jobs[0].subpaths, names.map((sheet) => `props/${sheet}`), 'it exports every sheet that asked');
    await untilCalled(before + 1);
    assert.deepEqual(calls[before], ['apps/cli/export.ts', rel, ...names.map((sheet) => `props/${sheet}`), '--progress'], 'in one run of the command');
    const later = await app.request(`/__api/preview?project=${name}&sheet=props/c3`);
    assert.equal(((await later.json()) as { job: { id: string } }).job.id, jobs[0].id, 'a sheet of a running export is answered by it');
    assert.equal(calls.length, before + 1);
    finish({ ok: true, output: 'done' });
  }

  // Test 4: the server's keys, readers and backend names are the exporter's, so a hit is never missed by a difference of spelling.
  {
    const ws = createWorkspace(REPO, SERVER_POLICY);
    const server = workspaceSourceReader(ws);
    const node = nodeSourceReader(REPO);
    assert.equal(await engineHash(server.read, server.list), await engineHash(node.read, node.list), 'the engine hash through the workspace is the exporter\'s');
    for (const [project, sheet] of [['tests/fixtures/primitives', 'props/crate.ts'], ['tests/fixtures/pixel', 'props/crate.ts']] as const) {
      const backendOf = { id: 'pixel', version: 'v' };
      const options = { read: node.read, list: node.list, projectDir: project, backend: backendOf, engine: 'e' };
      const request = { project: 'p', sheet, options: { mockup: false, trim: false, noJson: false } };
      assert.equal(
        await createKeyer({ ...options, read: server.read, list: server.list }).sheetKey(request),
        await createKeyer(options).sheetKey(request),
        `${project}/${sheet}: the key from the workspace's reads is the key from the disk's`,
      );
    }
    // Chromium's version comes from Playwright's manifest the same way whether or not a browser could start.
    const manifest = readFileSync(resolve(REPO, PLAYWRIGHT_MANIFEST), 'utf8');
    assert.equal(await chromiumBackend({ rootDir: REPO }).version(), backendVersion('chromium', { process, playwrightManifest: manifest }), 'Chromium\'s version as the key names it');
    assert.equal(await pixelBackend({ rootDir: REPO }).version(), backendVersion('pixel', { process, playwrightManifest: null }), 'and the pixel backend\'s');
    assert.equal(backendVersion('chromium', { process, playwrightManifest: null }), null, 'a Chromium that cannot be told is no key');
    // The cache folder written by the exporter is the one the server's store lists, in the same names and sizes.
    const fromNode = await nodeCacheStore(dir).list('blob');
    const fromServer = await workspaceCacheStore(ws, name).list('blob');
    assert.deepEqual(fromServer, fromNode, 'the same blobs with the same sizes');
    assert.ok(fromNode.length > 0);
  }

  console.log('✅ Preview route checks passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
