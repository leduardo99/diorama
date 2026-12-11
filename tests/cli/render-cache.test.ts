/**
 * REND-02 (D-32): the render cache. A sheet whose code, engine, backend and options are unchanged is served from
 * `<project>/.diorama/cache/` and nothing is drawn; any change to what the sheet is made of is a miss. The key is by
 * content (apps/cli/render/key.ts), so these tests edit each kind of input and look for the miss, and edit what is
 * outside the sheet and look for the hit: a stale hit shows a wrong image with no warning, which is the failure that matters.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { createKeyer } from '../../apps/cli/render/key.js';
import { nodeSourceReader } from '../../apps/cli/render/node-store.js';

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

const request = (project: { name: string }, sheet: string, options: Record<string, unknown> = {}) => ({ project: project.name, sheet, options });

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
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
}

console.log('✅ render cache checks passed');
