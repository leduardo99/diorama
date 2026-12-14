/**
 * REND-02 (D-32): the render cache. A sheet whose code, engine, backend and options are unchanged is served from
 * `<project>/.diorama/cache/` and nothing is drawn; any change to what the sheet is made of is a miss. The key is by
 * content (apps/cli/render/key.ts), so these tests edit each kind of input and look for the miss, and edit what is
 * outside the sheet and look for the hit: a stale hit shows a wrong image with no warning, which is the failure that matters.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { cacheInfoSchema, cacheStateSchema, parseJson } from '@diorama/schema';
import type { BackendOutput, BackendSession, RenderRequest } from '../../apps/cli/render/backend.js';
import { createRenderCache, type CacheStore, type StoredSheet } from '../../apps/cli/render/cache.js';
import { closureOf } from '../../apps/cli/render/closure.js';
import { engineHash } from '../../apps/cli/render/engine-hash.js';
import { createKeyer, sheetKey } from '../../apps/cli/render/key.js';
import { nodeCacheStore, nodeSourceReader } from '../../apps/cli/render/node-store.js';
import { lazySession, renderSheet } from '../../apps/cli/render/render-sheet.js';
import { writeRenderedSheet } from '../../apps/cli/render/write.js';
import { createSourceReader } from '../../apps/cli/sources.js';

console.log('🧪 Checking the render cache ...\n');

const ROOT = resolve('.');
const FIXTURES = 'tests/fixtures/primitives';
const BACKEND = { id: 'chromium', version: 'chromium test' };

const created: string[] = [];
let copies = 0;

/** A copy of the fixtures project under projects/ (without its exports or cache), removed when the test ends. */
function copyFixtures(): { name: string; dir: string; rel: string } {
  const name = `zz-cache-${process.pid}-${copies++}`;
  const dir = resolve('projects', name);
  created.push(dir);
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve(FIXTURES), dir, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) });
  return { name, dir, rel: `projects/${name}` };
}

/** Runs the real export command with `--timings --json`; the timing lines are on stderr, the report on stdout. */
function npmExport(project: string, args: string[] = []): { status: number | null; output: string; timings: Record<string, number>; report: any } {
  const run = spawnSync('npm', ['run', '--silent', 'export', '--', project, '--timings', '--json', ...args], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024,
  });
  const timings: Record<string, number> = {};
  for (const line of run.stderr.split('\n')) {
    try {
      const parsed = JSON.parse(line);
      if (typeof parsed?.timing === 'string') timings[parsed.timing] = parsed.ms;
    } catch { /* not a timing line */ }
  }
  let report: any;
  try {
    report = JSON.parse(run.stdout.slice(run.stdout.indexOf('{\n  "project"')));
  } catch { /* the export failed before it printed one */ }
  return { status: run.status, output: `${run.stdout}${run.stderr}`, timings, report };
}

/** Every file under `dir` with its bytes, by path relative to it. */
function treeOf(dir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.set(relative(dir, full).split('\\').join('/'), readFileSync(full));
    }
  };
  walk(dir);
  return files;
}

/** A keyer over a project of the repository, reading its files as they are now. */
function keyerOf(project: { rel: string }, overrides: { engine?: string; backend?: { id: string; version: string } } = {}) {
  const sources = nodeSourceReader(ROOT);
  return createKeyer({ read: sources.read, list: sources.list, projectDir: project.rel, backend: overrides.backend ?? BACKEND, engine: overrides.engine ?? 'engine-1' });
}

const request = (project: { name: string }, sheet: string, options: Record<string, unknown> = {}): RenderRequest => ({ project: project.name, sheet, options });
const SHEETS = ['props/cube.ts', 'props/ramp.ts', 'props/sphere.ts', 'sprites/outlined.ts', 'tiles/floor.ts', 'characters/figure/idle.ts'];
const append = (file: string, text: string) => writeFileSync(file, `${readFileSync(file, 'utf8')}${text}`);
const hex = /^[0-9a-f]{64}$/;

/** The keys of every fixture sheet, read from the project as it is now. */
async function keysOf(project: { name: string; rel: string }, overrides: Parameters<typeof keyerOf>[1] = {}, options: Record<string, unknown> = {}): Promise<Record<string, string>> {
  const keyer = keyerOf(project, overrides);
  const keys: Record<string, string> = {};
  for (const sheet of SHEETS) keys[sheet] = await keyer.sheetKey(request(project, sheet, options));
  return keys;
}

/** The sheets whose key differs between two sets. */
const changedBetween = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((sheet) => a[sheet] !== b[sheet]).sort();

/** A cache store in memory: what the cache sees of a folder, with the sizes. */
function memoryStore(): CacheStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async read(rel) { return files.get(rel) ?? null; },
    async write(rel, data) { files.set(rel, typeof data === 'string' ? new TextEncoder().encode(data) : data); },
    async list(dir) { return [...files].filter(([rel]) => rel.startsWith(`${dir}/`) && !rel.slice(dir.length + 1).includes('/')).map(([rel, bytes]) => ({ name: rel.slice(dir.length + 1), bytes: bytes.length })).sort((a, b) => (a.name < b.name ? -1 : 1)); },
    async remove(rel) { files.delete(rel); },
  };
}

/** A render of `bytes` bytes of picture and a small atlas, different for every `id`. */
function stored(id: string, bytes = 1000, reads: Record<string, string> = {}): StoredSheet {
  const page = new Uint8Array(bytes).map((_, i) => (i * 31 + id.charCodeAt(0)) % 251);
  return { reads, format: 'png', pages: [page], atlas: JSON.stringify({ meta: { image: `${id}.png` }, frames: {} }), pagesOwned: true, label: `${id} label`, frames: 1 };
}
const keyFor = (name: string) => name.padEnd(64, '0').replace(/[^0-9a-f]/g, '0');
const pageOf = (sheet: StoredSheet | null) => (sheet ? [...sheet.pages[0].slice(0, 4)].join(',') : null);

/** A session that draws a two-frame sheet of its own bytes and counts how often it is asked. */
function fakeSession(counter: { renders: number }): BackendSession {
  return {
    async render(req) {
      counter.renders++;
      const output: BackendOutput = {
        image: new TextEncoder().encode(`png:${req.sheet}:${counter.renders}`),
        format: 'png',
        scale: 1,
        reads: {},
        meta: { width: 64, height: 32, format: 'png', quality: 100, scale: 1, background: 'transparent', frameCount: 2, frameWidth: 32, frameHeight: 32, fps: 5, directionCount: 1, directionNames: ['S'], pivot: { x: 16, y: 30 }, data: null },
      };
      return output;
    },
    async close() {},
  };
}

try {
  // Test 1 (tracer): the second export of the fixtures is all cache hits, starts no server or browser, and writes the same bytes.
  {
    const project = copyFixtures();
    const first = npmExport(project.rel);
    assert.equal(first.status, 0, `the first export must exit 0:\n${first.output}`);
    const sheets = first.report.successCount as number;
    assert.ok(sheets >= 6, `the fixtures export ${sheets} sheets`);
    assert.deepEqual(first.report.cache, { hits: 0, misses: sheets }, 'a first export draws every sheet');
    assert.ok(existsSync(join(project.dir, '.diorama/cache')), 'the cache is in <project>/.diorama/cache/');
    const written = treeOf(join(project.dir, 'assets'));

    // The images are removed, so the second export has nothing to compare with but the cache.
    rmSync(join(project.dir, 'assets'), { recursive: true, force: true });
    const second = npmExport(project.rel);
    assert.equal(second.status, 0, `the second export must exit 0:\n${second.output}`);
    assert.deepEqual(second.report.cache, { hits: sheets, misses: 0 }, 'a second export draws nothing');
    assert.equal(second.timings.browser, 0, 'no browser started');
    assert.equal(second.timings.server, 0, 'no Vite server started');
    const again = treeOf(join(project.dir, 'assets'));
    assert.deepEqual([...again.keys()], [...written.keys()], 'the same files are written');
    for (const [file, bytes] of written) assert.ok(again.get(file)!.equals(bytes), `${file} is byte-identical`);

    // --no-cache draws everything again, and writes the same bytes.
    rmSync(join(project.dir, 'assets'), { recursive: true, force: true });
    const drawn = npmExport(project.rel, ['--no-cache']);
    assert.equal(drawn.status, 0, `--no-cache must exit 0:\n${drawn.output}`);
    assert.equal(drawn.report.cache, undefined, '--no-cache reports no cache');
    assert.ok(drawn.timings.browser > 0, '--no-cache starts the browser');
    for (const [file, bytes] of treeOf(join(project.dir, 'assets'))) assert.ok(written.get(file)!.equals(bytes), `${file} is byte-identical when drawn again`);
  }

  // Test 2: the key of props/cube does not move when a file outside its closure is edited.
  {
    const project = copyFixtures();
    const before = await keyerOf(project).sheetKey(request(project, 'props/cube.ts'));
    assert.match(before, /^[0-9a-f]{64}$/, 'the key is a sha256');
    writeFileSync(join(project.dir, 'src/figure/character.ts'), `${readFileSync(join(project.dir, 'src/figure/character.ts'), 'utf8')}\n// an edit the cube never reaches\n`);
    assert.equal(await keyerOf(project).sheetKey(request(project, 'props/cube.ts')), before, 'an edit outside the closure is a hit');
    writeFileSync(join(project.dir, 'README.md'), 'notes\n');
    assert.equal(await keyerOf(project).sheetKey(request(project, 'props/cube.ts')), before, 'a file that nothing imports is a hit');
  }

  // Test 3: an edit to a file the sheet reaches is a miss for the sheets that reach it, and a hit for the others.
  {
    const project = copyFixtures();
    const before = await keysOf(project);
    assert.equal(new Set(Object.values(before)).size, SHEETS.length, 'every sheet has its own key');
    for (const key of Object.values(before)) assert.match(key, hex);
    assert.deepEqual(await keysOf(project), before, 'the same files give the same keys');

    append(join(project.dir, 'src/shapes.ts'), '\n// an edit\n');
    const afterShapes = await keysOf(project);
    assert.deepEqual(changedBetween(before, afterShapes), ['props/cube.ts', 'props/ramp.ts', 'props/sphere.ts', 'sprites/outlined.ts', 'tiles/floor.ts'], 'src/shapes.ts misses every sheet that imports it');
    assert.equal(afterShapes['characters/figure/idle.ts'], before['characters/figure/idle.ts'], 'and hits the figure, which does not');

    append(join(project.dir, 'src/theme.ts'), '\n// an edit\n');
    assert.deepEqual(changedBetween(afterShapes, await keysOf(project)), [...SHEETS].sort(), 'the theme is reached by every sheet');

    // The sheet itself.
    const afterTheme = await keysOf(project);
    append(join(project.dir, 'sheets/props/cube.ts'), '// a comment\n');
    assert.deepEqual(changedBetween(afterTheme, await keysOf(project)), ['props/cube.ts'], 'an edit to the sheet file misses that sheet alone');
  }

  // Test 4: a .json file a sheet imports is in its closure; the style lock is not (it comes through the read-set); a dynamic form widens it to src/.
  {
    const project = copyFixtures();
    writeFileSync(join(project.dir, 'src/palette.json'), '{"ink":"#111111"}\n');
    writeFileSync(join(project.dir, 'sheets/props/with-json.ts'), "import palette from '../../src/palette.json';\nexport { cube as default } from '../../src/shapes';\nvoid palette;\n");
    writeFileSync(join(project.dir, 'style.lock.json'), '{"version":1}\n');
    writeFileSync(join(project.dir, 'sheets/props/with-lock.ts'), "import lock from '../../style.lock.json';\nexport { cube as default } from '../../src/shapes';\nvoid lock;\n");
    writeFileSync(join(project.dir, 'sheets/props/dynamic.ts'), "export { cube as default } from '../../src/shapes';\nexport const later = () => import('../../src/figure/character');\n");
    writeFileSync(join(project.dir, 'sheets/props/globbed.ts'), "export { cube as default } from '../../src/shapes';\nexport const all = import.meta.glob('../../src/**/*.ts');\n");
    const sources = nodeSourceReader(ROOT);
    const keyOf = (sheet: string) => keyerOf(project).sheetKey(request(project, sheet));

    const jsonBefore = await keyOf('props/with-json.ts');
    const closure = await closureOf(`${project.rel}/sheets/props/with-json.ts`, sources.read, sources.list, project.rel);
    assert.ok(closure.files.some(([file]) => file === `${project.rel}/src/palette.json`), 'a .json import is in the closure');
    assert.equal(closure.fallback, false, 'a plain import needs no fallback');
    writeFileSync(join(project.dir, 'src/palette.json'), '{"ink":"#222222"}\n');
    assert.notEqual(await keyOf('props/with-json.ts'), jsonBefore, 'editing the .json misses');

    const lockBefore = await keyOf('props/with-lock.ts');
    const lockClosure = await closureOf(`${project.rel}/sheets/props/with-lock.ts`, sources.read, sources.list, project.rel);
    assert.ok(!lockClosure.files.some(([file]) => file.endsWith('style.lock.json')), 'the style lock is never part of the closure');
    writeFileSync(join(project.dir, 'style.lock.json'), '{"version":1,"tokens":{"a":"b"}}\n');
    assert.equal(await keyOf('props/with-lock.ts'), lockBefore, 'an edit to the lock does not move the key (the entry\'s read-set holds it)');

    for (const sheet of ['props/dynamic.ts', 'props/globbed.ts']) {
      const reached = await closureOf(`${project.rel}/sheets/${sheet}`, sources.read, sources.list, project.rel);
      assert.equal(reached.fallback, true, `${sheet}: a form the scanner cannot follow sets the fallback`);
      assert.ok(reached.files.some(([file]) => file === `${project.rel}/src/figure/character.ts`), `${sheet}: the fallback hashes all of src/`);
      const was = await keyOf(sheet);
      append(join(project.dir, 'src/figure/character.ts'), '\n// an edit\n');
      assert.notEqual(await keyOf(sheet), was, `${sheet}: any file of src/ is a miss`);
    }
    assert.equal((await closureOf(`${project.rel}/sheets/props/cube.ts`, sources.read, sources.list, project.rel)).fallback, false, 'a sheet without such a form keeps its exact closure');

    // The stale badge follows .json too, through the same scanner: a lock newer than the sheet's image makes it out of date.
    const lockFile = join(project.dir, 'src/palette.json');
    const future = new Date(Date.now() + 3_600_000);
    utimesSync(lockFile, future, future);
    const scan = await createSourceReader()(join(project.dir, 'sheets/props/with-json.ts'));
    assert.ok(scan.newest >= future.getTime() - 1000, 'the stale badge sees a .json file the sheet imports');
  }

  // Test 5: the engine, the backend and every option are part of the key; an option left out and one at its default are one key.
  {
    const project = copyFixtures();
    const base = await keysOf(project);
    assert.deepEqual(changedBetween(base, await keysOf(project, { engine: 'engine-2' })), [...SHEETS].sort(), 'a changed engine misses every sheet');
    assert.deepEqual(changedBetween(base, await keysOf(project, { backend: { id: 'chromium', version: 'chromium 2' } })), [...SHEETS].sort(), 'a changed backend version misses every sheet');
    assert.deepEqual(changedBetween(base, await keysOf(project, { backend: { id: 'chromium', version: 'chromium test on another platform' } })), [...SHEETS].sort(), 'the same Chromium on another platform misses every sheet');
    assert.deepEqual(changedBetween(base, await keysOf(project, {}, { scale: 3 })), [...SHEETS].sort(), '--scale misses every sheet it applies to');
    assert.deepEqual(await keysOf(project), base, 'and the plain keys are as they were: the other option set is untouched');
    const explicit = { mockup: false, trim: false, noJson: false };
    assert.deepEqual(await keysOf(project, {}, explicit), base, 'flags left out and flags set to false are one key');
    assert.notEqual((await keysOf(project, {}, { trim: true }))[SHEETS[0]], base[SHEETS[0]], '--trim is part of the key');
    assert.notEqual((await keysOf(project, {}, { format: 'jpeg' }))[SHEETS[0]], base[SHEETS[0]], '--format is part of the key');
    assert.notEqual((await keysOf(project, {}, { mockup: true }))[SHEETS[0]], base[SHEETS[0]], '--mockup is part of the key');
    assert.notEqual((await keysOf(project, {}, { noJson: true }))[SHEETS[0]], base[SHEETS[0]], '--no-json is part of the key');

    // A group is its members' closures plus its layout; where a copy is mirrored to is no part of the picture.
    const keyer = keyerOf(project);
    const group = { project: project.name, sheets: ['props/cube.ts', 'props/ramp.ts'], layout: 'grid' as const };
    const grid = await keyer.groupKey(group);
    assert.equal(await keyer.groupKey({ ...group, outDir: 'somewhere/else' }), grid, 'outDir is a copy made afterwards, not a render input');
    for (const change of [{ gap: 4 }, { cols: 2 }, { sheetName: 'named' }, { folder: 'props' }, { layout: 'compact' as const }, { sheets: ['props/ramp.ts', 'props/cube.ts'] }]) {
      assert.notEqual(await keyer.groupKey({ ...group, ...change }), grid, `a group's ${Object.keys(change)[0]} is part of its key`);
    }
    assert.notEqual(grid, await keyer.sheetKey(request(project, 'props/cube.ts')), 'a group and a sheet never share a key');
    append(join(project.dir, 'src/figure/character.ts'), '\n// an edit\n');
    assert.equal(await keyerOf(project).groupKey(group), grid, 'a group of sheets that do not reach an edited file hits');
    append(join(project.dir, 'src/space.ts'), '\n// an edit\n');
    assert.notEqual(await keyerOf(project).groupKey(group), grid, 'a group misses when any member reaches the edited file');

    // The engine hash is of content: packages' src and the render path count, everything else does not.
    const tree = new Map<string, string>([
      ['packages/core/src/a.ts', 'a'], ['packages/core/README.md', 'readme'], ['packages/draw/src/deep/b.ts', 'b'],
      ['apps/cli/render/x.ts', 'x'], ['apps/cli/png.ts', 'png'], ['apps/cli/cli.ts', 'cli'], ['apps/server/src/app.ts', 'server'], ['package-lock.json', 'lock'],
    ]);
    const hashOf = async () => {
      const read = async (rel: string) => (tree.has(rel) ? new TextEncoder().encode(tree.get(rel)) : null);
      const list = async (dir: string) => {
        const names = new Set<string>();
        for (const rel of tree.keys()) if (rel.startsWith(`${dir}/`)) { const rest = rel.slice(dir.length + 1); names.add(rest.includes('/') ? `${rest.split('/')[0]}/` : rest); }
        return [...names].sort();
      };
      return engineHash(read, list);
    };
    const engineBefore = await hashOf();
    assert.match(engineBefore, hex);
    tree.set('packages/core/README.md', 'edited'); tree.set('apps/cli/cli.ts', 'edited'); tree.set('apps/server/src/app.ts', 'edited');
    assert.equal(await hashOf(), engineBefore, 'a README, the dispatcher and the server are not the engine');
    for (const file of ['packages/core/src/a.ts', 'packages/draw/src/deep/b.ts', 'apps/cli/render/x.ts', 'apps/cli/png.ts', 'package-lock.json']) {
      const was = tree.get(file)!;
      tree.set(file, 'changed');
      assert.notEqual(await hashOf(), engineBefore, `${file} is part of the engine hash`);
      tree.set(file, was);
    }
    const real = nodeSourceReader(ROOT);
    assert.match(await engineHash(real.read, real.list), hex, 'the real repository has an engine hash');
  }

  // Test 6: a cache hit is the render: the same pages, atlas, label and files, and the session is never opened.
  {
    const project = copyFixtures();
    const sources = nodeSourceReader(ROOT);
    const cacheDir = mkdtempSync(join(tmpdir(), 'diorama-cache-'));
    created.push(cacheDir);
    const counter = { renders: 0 };
    let opens = 0;
    const pass = () => ({
      cache: createRenderCache(nodeCacheStore(cacheDir)),
      keyer: createKeyer({ read: sources.read, list: sources.list, projectDir: project.rel, backend: BACKEND, engine: 'engine-1' }),
    });
    const open = async () => { opens++; return fakeSession(counter); };
    const req = request(project, 'props/cube.ts');

    const first = pass();
    const session1 = lazySession(open);
    const drawn = await renderSheet(session1, req, first);
    assert.equal(drawn.cached, undefined, 'the first call draws');
    assert.equal(opens, 1);
    await session1.close();

    const second = pass();
    const session2 = lazySession(open);
    const served = await renderSheet(session2, req, second);
    await session2.close();
    assert.equal(served.cached, true, 'the second call is served from the cache');
    assert.equal(opens, 1, 'a hit never opens the session');
    assert.equal(counter.renders, 1, 'and draws nothing');
    assert.deepEqual([...served.pages[0]], [...drawn.pages[0]], 'the same picture');
    assert.equal(JSON.stringify(served.atlas), JSON.stringify(drawn.atlas), 'the same atlas, key for key');
    assert.deepEqual({ ...served, pages: [], backendMs: 0, cached: undefined, atlas: null }, { ...drawn, pages: [], backendMs: 0, cached: undefined, atlas: null }, 'the same label, format, frames and ownership');
    assert.deepEqual(second.cache.stats, { hits: 1, misses: 0 });

    const out1 = mkdtempSync(join(tmpdir(), 'diorama-out-'));
    const out2 = mkdtempSync(join(tmpdir(), 'diorama-out-'));
    created.push(out1, out2);
    await writeRenderedSheet(drawn, out1, 'props/cube');
    await writeRenderedSheet(served, out2, 'props/cube');
    for (const [file, bytes] of treeOf(out1)) assert.ok(treeOf(out2).get(file)!.equals(bytes), `${file} is byte-identical, hit or miss`);

    // A sheet that fails is not stored: the next call tries again.
    const failing: BackendSession = { async render() { throw new Error('this sheet fails'); }, async close() {} };
    const other = request(project, 'props/ramp.ts');
    await assert.rejects(renderSheet(failing, other, pass()), /this sheet fails/);
    const retry = await renderSheet(fakeSession(counter), other, pass());
    assert.equal(retry.cached, undefined, 'a failed render left nothing behind');

    // A cache that cannot be written leaves the export as it was.
    const broken = { ...pass(), cache: createRenderCache({ ...nodeCacheStore(cacheDir), async write() { throw new Error('read-only'); } }) };
    assert.equal((await renderSheet(fakeSession(counter), request(project, 'props/sphere.ts'), broken)).cached, undefined, 'an unwritable cache is a miss, not a failure');
  }

  // Test 7: the read-set (D-38). A hit needs every read of the entry to equal its current value; entries of one key coexist.
  {
    const store = memoryStore();
    const cache = createRenderCache(store);
    const key = keyFor('a1');
    await cache.put(key, stored('one', 500, { 'token:ink': '#111' }));
    await cache.put(key, stored('two', 500, { 'token:ink': '#222' }));
    const current = (ink: string | undefined) => (path: string) => (path === 'token:ink' ? ink : undefined);
    assert.equal((await cache.get(key, current('#111')))?.label, 'one label', 'the entry whose reads hold is served');
    assert.equal((await cache.get(key, current('#222')))?.label, 'two label', 'another read-set of the same key is another entry');
    assert.equal(await cache.get(key, current('#333')), null, 'a read that changed is a miss');
    assert.equal(await cache.get(key, current(undefined)), null, 'a read that is gone is a miss');
    await cache.put(key, stored('three', 500, { 'token:ink': '#111' }));
    assert.equal((await cache.info()).entries, 2, 'the same read-set replaces its entry');
    assert.equal((await cache.get(key, current('#111')))?.label, 'three label');
    await cache.put(keyFor('b2'), stored('plain'));
    assert.equal((await cache.get(keyFor('b2'), () => undefined))?.label, 'plain label', 'an empty read-set always holds');
    await assert.rejects(cache.get('../../escape', () => undefined), /not a key/, 'only a sha256 names an index file');
  }

  // Test 8: the size cap evicts the least recently used entries, by a counter and not a clock, the same way every time.
  {
    const run = async () => {
      const store = memoryStore();
      const entry = 1000;
      const cache = createRenderCache(store, { capBytes: entry * 2 + 600 });
      const keys = ['a1', 'b2', 'c3', 'd4'].map(keyFor);
      await cache.put(keys[0], stored('a', entry));
      await cache.put(keys[1], stored('b', entry));
      assert.ok(await cache.get(keys[0], () => undefined), 'a is used again, so b is the least recently used');
      await cache.put(keys[2], stored('c', entry));
      const survivors = async () => (await Promise.all(keys.map(async (key, i) => ((await cache.get(key, () => undefined)) ? 'abcd'[i] : '')))).join('');
      assert.equal(await survivors(), 'ac', 'writing a third evicts b, the least recently used');
      await cache.put(keys[3], stored('d', entry));
      assert.equal(await survivors(), 'cd', 'then a, which c and d outlived, and recency follows the gets');
      const info = await cache.info();
      assert.ok(info.bytes <= entry * 2 + 600, `the blobs fit the cap (${info.bytes} bytes)`);
      const state = parseJson(new TextDecoder().decode(store.files.get('state.json')!), cacheStateSchema, 'state.json');
      assert.ok(state.ok && state.value.tick >= 4, 'recency is a counter in state.json');
      return [...store.files.keys()].sort();
    };
    assert.deepEqual(await run(), await run(), 'two runs of the same sequence leave the same files');

    // An entry bigger than the cap is kept: the newest is never evicted.
    const store = memoryStore();
    const cache = createRenderCache(store, { capBytes: 100 });
    await cache.put(keyFor('a1'), stored('a', 1000));
    assert.ok(await cache.get(keyFor('a1'), () => undefined), 'the only entry stays even over the cap');
    await cache.put(keyFor('b2'), stored('b', 1000));
    assert.equal(await cache.get(keyFor('a1'), () => undefined), null, 'a second one evicts the first');
    assert.ok(await cache.get(keyFor('b2'), () => undefined));

    // Two entries that share a picture hold one blob; evicting one keeps the blob for the other.
    const shared = memoryStore();
    const sharing = createRenderCache(shared, { capBytes: 1500 });
    await sharing.put(keyFor('a1'), stored('x', 1000));
    await sharing.put(keyFor('b2'), { ...stored('x', 1000), label: 'twin' });
    assert.equal((await sharing.info()).entries, 2);
    assert.ok((await sharing.info()).bytes < 2000, 'a shared picture is counted once');
  }

  // Test 9: a blob that no longer matches its name is a miss, deleted and rewritten; an index that does not fit is a miss.
  {
    const home = mkdtempSync(join(tmpdir(), 'diorama-cache-'));
    created.push(home);
    const store = nodeCacheStore(home);
    const cache = createRenderCache(store);
    const key = keyFor('c0ffee');
    await cache.put(key, stored('good', 800));
    const before = await cache.get(key, () => undefined);
    assert.ok(before, 'the stored sheet is served');
    const [picture] = (await store.list('blob')).filter((file) => file.bytes === 800);
    assert.ok(picture, 'the picture is a blob named by its hash');
    assert.match(picture.name, hex);

    writeFileSync(join(home, '.diorama/cache/blob', picture.name), new Uint8Array(800).fill(7));
    assert.equal(await cache.get(key, () => undefined), null, 'bytes that are not the blob\'s name are a miss');
    assert.ok(!(await store.list('blob')).some((file) => file.name === picture.name), 'and the blob is deleted');
    await cache.put(key, stored('good', 800));
    const again = await cache.get(key, () => undefined);
    assert.equal(pageOf(again), pageOf(before), 'the next render rewrites it, and it is served again');
    assert.ok((await store.list('blob')).some((file) => file.name === picture.name), 'under the same name');

    // A missing blob.
    await store.remove(`blob/${picture.name}`);
    assert.equal(await cache.get(key, () => undefined), null, 'a blob that is gone is a miss');
    await cache.put(key, stored('good', 800));

    // An index that is not JSON, one that does not fit the schema, one that names a path instead of a blob.
    const index = join(home, `.diorama/cache/index/${key}.json`);
    for (const bad of ['not json', '[{"reads":{},"surprise":1}]', JSON.stringify([{ reads: {}, format: 'png', pages: ['../../../etc/passwd'], atlas: null, pagesOwned: true, label: 'x', used: 1 }])]) {
      writeFileSync(index, bad);
      assert.equal(await cache.get(key, () => undefined), null, `an index that does not fit is a miss: ${bad.slice(0, 30)}`);
    }
    await cache.put(key, stored('good', 800));
    assert.ok(await cache.get(key, () => undefined), 'a put replaces the broken index');
  }

  // Test 10: writes are renamed into place and several writers on one folder never leave a half-written file (the backstop for a viewer and a CLI sharing it).
  {
    const home = mkdtempSync(join(tmpdir(), 'diorama-cache-'));
    created.push(home);
    const a = createRenderCache(nodeCacheStore(home));
    const b = createRenderCache(nodeCacheStore(home));
    const keys = Array.from({ length: 12 }, (_, i) => keyFor(`${i.toString(16)}f`));
    await Promise.all(keys.flatMap((key, i) => [a.put(key, stored(`s${i}`, 3000)), b.put(key, stored(`s${i}`, 3000))]));
    const all = treeOf(join(home, '.diorama/cache'));
    assert.ok(![...all.keys()].some((file) => file.endsWith('.tmp')), 'no temporary file is left behind');
    for (const [i, key] of keys.entries()) {
      for (const cache of [a, b]) assert.equal((await cache.get(key, () => undefined))?.label, `s${i} label`, 'each entry is whole, whichever writer got there last');
    }
    assert.equal((await a.info()).entries, keys.length, 'one entry per key, not one per writer');
  }

  // Test 11: `npm run cache -- info|clear <project>`.
  {
    const project = copyFixtures();
    const cli = (...args: string[]) => spawnSync('npm', ['run', '--silent', 'cache', '--', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32' });
    assert.equal(npmExport(project.rel).status, 0);
    const info = cli('info', project.rel, '--json');
    assert.equal(info.status, 0, info.stderr);
    const full = parseJson(info.stdout, cacheInfoSchema, 'cache info');
    assert.ok(full.ok, `the report fits cacheInfoSchema: ${info.stdout}`);
    assert.ok(full.ok && full.value.entries >= 6 && full.value.bytes > 0, 'a project that was exported holds its sheets');
    assert.match(cli('info', project.rel).stdout, /cached sheets?, .* MB of 512\.0 MB/, 'the plain report says the size against the cap');

    const cleared = cli('clear', project.rel, '--json');
    assert.equal(cleared.status, 0, cleared.stderr);
    const after = parseJson(cli('info', project.rel, '--json').stdout, cacheInfoSchema, 'cache info');
    assert.ok(after.ok && after.value.entries === 0 && after.value.bytes === 0, 'clear leaves no entry');
    assert.deepEqual([...treeOf(join(project.dir, '.diorama/cache')).keys()], [], 'and no file');
    assert.equal(npmExport(project.rel).report.cache.hits, 0, 'the next export draws every sheet');

    assert.notEqual(cli('wipe', project.rel).status, 0, 'an action that is not clear or info is refused');
    assert.notEqual(cli('info').status, 0, 'a project is required');
    assert.notEqual(cli('info', 'no-such-project').status, 0, 'a missing project is reported');
    assert.notEqual(cli('info', project.rel, '--bogus').status, 0, 'an option it does not take is refused');
  }

  // Test 12: inspect and contact read a project's sheet through renderSheet: the same numbers cold and warm, and as the export on disk.
  {
    const project = copyFixtures();
    const cli = (command: string, ...args: string[]) => spawnSync('npm', ['run', '--silent', command, '--', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32' });
    const count = () => (existsSync(join(project.dir, '.diorama/cache/index')) ? readdirSync(join(project.dir, '.diorama/cache/index')).length : 0);
    assert.equal(count(), 0, 'nothing is cached yet');
    const cold = cli('inspect', project.rel, 'props/cube', '--json');
    assert.equal(cold.status, 0, cold.stderr);
    assert.equal(count(), 1, 'inspect draws the sheet and caches it');
    const warm = cli('inspect', project.rel, 'props/cube', '--json');
    assert.equal(warm.stdout, cold.stdout, 'the same numbers before and after the cache is warm');
    assert.equal(count(), 1, 'the second inspect is a hit');
    assert.ok(!existsSync(join(project.dir, 'assets')), 'inspect writes no export');

    // The export of the same sheet is the same image, so the inspect of its file (the path form, read from the disk as it is) says the same.
    assert.equal(npmExport(project.rel, ['props/cube']).report.cache.hits, 1, 'the export is served by what inspect cached: one pipeline');
    const byPath = cli('inspect', `${project.rel}/assets/props/cube.png`, '--json');
    assert.equal(byPath.stdout, cold.stdout, 'the path of the export gives the same report');
    // The same file copied outside assets/ is read as it is, and says the same: the file on disk is the image the pipeline made.
    mkdirSync(join(project.dir, 'review/copy'), { recursive: true });
    cpSync(join(project.dir, 'assets/props/cube.png'), join(project.dir, 'review/copy/cube.png'));
    cpSync(join(project.dir, 'assets/props/cube.json'), join(project.dir, 'review/copy/cube.json'));
    const fromDisk = JSON.parse(cli('inspect', `${project.rel}/review/copy/cube.png`, '--json').stdout);
    const throughRenderer = JSON.parse(cold.stdout);
    assert.deepEqual({ ...fromDisk, file: '' }, { ...throughRenderer, file: '' }, 'the numbers are those of the file the export writes');

    const sheet = cli('contact', project.rel, 'props/cube', '--json');
    assert.equal(sheet.status, 0, sheet.stderr);
    assert.ok(JSON.parse(sheet.stdout).file.startsWith(`${project.rel}/review/contact/props/cube-contact`), 'contact writes into review/contact/ at the sheet\'s path, as for an export');
    assert.notEqual(cli('inspect', project.rel, 'props/none').status, 0, 'a sheet the project does not have is reported');
  }
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
}

console.log('✅ render cache checks passed');
