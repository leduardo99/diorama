/**
 * LOCK-03 for Chromium sheets (D-32, D-38): a sheet that draws from the style lock is stored in the render cache with the hash of
 * the whole lock (`'*'`), so editing one token re-renders the project's sheets on the next export, and a project whose lock did not
 * change stays a hit. `style.lock.json` is not part of a sheet's import closure (apps/cli/render/closure.ts), so without that
 * read-set an edit of the lock would be served from the cache with no warning. Plan 02-08 extends this for pixel sheets, whose
 * read-sets are exact.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { createLockReads } from '../../apps/cli/render/lock-hash.js';

console.log('🧪 Checking that an edit of the style lock re-renders ...\n');

const ROOT = resolve('.');
const FIXTURES = 'tests/fixtures/primitives';
const created: string[] = [];
let copies = 0;

/** A copy of the fixtures project under projects/ (without its exports or cache), removed when the test ends. */
function copyFixtures(): { name: string; dir: string; rel: string } {
  const name = `zz-lock-${process.pid}-${copies++}`;
  const dir = resolve('projects', name);
  created.push(dir);
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve(FIXTURES), dir, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) });
  return { name, dir, rel: `projects/${name}` };
}

/** Runs the real export command; the report is on stdout. */
function exportOf(project: string): { sheets: number; cache: { hits: number; misses: number } } {
  const run = spawnSync('npm', ['run', '--silent', 'export', '--', project, '--json'], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(run.status, 0, `the export of ${project} must exit 0:\n${run.stdout}${run.stderr}`);
  const report = JSON.parse(run.stdout.slice(run.stdout.indexOf('{\n  "project"')));
  return { sheets: report.successCount, cache: report.cache };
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

const lockFile = (project: { dir: string }) => join(project.dir, 'style.lock.json');
const setToken = (project: { dir: string }, name: string, from: string, to: string) => {
  const text = readFileSync(lockFile(project), 'utf8');
  assert.ok(text.includes(`"${name}": "${from}"`), `the lock has ${name} ${from}`);
  writeFileSync(lockFile(project), text.replace(`"${name}": "${from}"`, `"${name}": "${to}"`));
};

try {
  const a = copyFixtures();
  const b = copyFixtures();

  // Both projects are exported once, then again: all hits.
  const firstA = exportOf(a.rel);
  const sheets = firstA.sheets;
  assert.ok(sheets >= 6, `the fixtures export ${sheets} sheets`);
  assert.deepEqual(firstA.cache, { hits: 0, misses: sheets }, 'a first export draws every sheet');
  exportOf(b.rel);
  assert.deepEqual(exportOf(a.rel).cache, { hits: sheets, misses: 0 }, 'an unchanged project renders nothing the second time');
  const before = treeOf(join(a.dir, 'assets'));

  // Test 9a: one token of A's lock changes: every Chromium sheet of A re-renders, and at least the cube is drawn with the new color.
  setToken(a, 'ink', '#15131a', '#15131b');
  assert.deepEqual(exportOf(a.rel).cache, { hits: 0, misses: sheets }, 'a token edit of the lock re-renders every sheet of the project');
  const after = treeOf(join(a.dir, 'assets'));
  assert.ok(![...before].every(([file, bytes]) => after.get(file)?.equals(bytes)), 'a sheet drawn with the edited token changed');

  // Test 9b: B's lock did not change, so B stays all hits while A re-rendered.
  assert.deepEqual(exportOf(b.rel).cache, { hits: sheets, misses: 0 }, 'a project whose lock did not change stays all hits');

  // Putting the token back finds the first render again (one entry per read-set).
  setToken(a, 'ink', '#15131b', '#15131a');
  assert.deepEqual(exportOf(a.rel).cache, { hits: sheets, misses: 0 }, 'the lock as it was is served from what was stored for it');
  const back = treeOf(join(a.dir, 'assets'));
  for (const [file, bytes] of before) assert.ok(back.get(file)!.equals(bytes), `${file} is byte-identical after the round trip`);

  // The file's key order and layout are not the lock's content: the same lock written another way is a hit.
  const parsed = JSON.parse(readFileSync(lockFile(a), 'utf8'));
  const reversed = Object.fromEntries(Object.entries(parsed).reverse());
  writeFileSync(lockFile(a), JSON.stringify(reversed));
  assert.deepEqual(exportOf(a.rel).cache, { hits: sheets, misses: 0 }, 'the same lock with its keys in another order stays a hit');

  // A change to a ramp's order is a change to the lock.
  const swapped = JSON.parse(readFileSync(lockFile(a), 'utf8'));
  swapped.palette.ramps.cloth = ['cloth', 'clothDark', 'clothLit'];
  writeFileSync(lockFile(a), JSON.stringify(swapped));
  assert.deepEqual(exportOf(a.rel).cache, { hits: 0, misses: sheets }, 'a ramp in another order is another lock');

  // A lock that is there and cannot be read stops the pass instead of reading as "no lock" (which would match every stored sheet).
  const unreadable = createLockReads(async () => null, async () => ['src/', 'style.lock.json'], 'projects/x');
  await assert.rejects(unreadable(), /style lock/);
  assert.deepEqual(await createLockReads(async () => null, async () => ['src/'], 'projects/x')(), {}, 'a project with no lock reads nothing of it');
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
}

console.log('✅ style lock re-render checks passed');
