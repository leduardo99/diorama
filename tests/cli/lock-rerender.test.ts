/**
 * LOCK-03 for Chromium sheets (D-32, D-38): a sheet that draws from the style lock is stored in the render cache with the hash of
 * the whole lock (`'*'`), so editing one token re-renders the project's sheets on the next export, and a project whose lock did not
 * change stays a hit. `style.lock.json` is not part of a sheet's import closure (apps/cli/render/closure.ts), so without that
 * read-set an edit of the lock would be served from the cache with no warning.
 *
 * A sheet whose backend reports exact reads has an exact read-set (plan 02-08, LOCK-03): the tokens and fields its drawing read, so
 * editing a token it did not read leaves its cache entry, its atlas and its image as they were, and editing one it did read re-renders
 * it alone. No backend reports exact reads today, so a stub session (tests/cli/stub-session.ts) that says what it read keeps the
 * mechanism tested in-process. `lockValueAt` is the one resolver every reader of a read-set uses.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { createRenderCache } from '../../apps/cli/render/cache.js';
import { createKeyer } from '../../apps/cli/render/key.js';
import { ABSENT, createLockReads, createLockStamp, lockHashOf, lockValueAt, orderPath } from '../../apps/cli/render/lock-hash.js';
import { nodeCacheStore, nodeSourceReader } from '../../apps/cli/render/node-store.js';
import { renderSheet } from '../../apps/cli/render/render-sheet.js';
import { stubSession } from './stub-session.js';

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

// Test 2: lockValueAt answers every read-set path from the lock alone.
{
  const lock = JSON.parse(readFileSync(resolve(FIXTURES, 'style.lock.json'), 'utf8'));
  assert.equal(lockValueAt(lock, 'palette.tokens.wood'), '#6c4f38', 'a token reads as its color');
  assert.equal(lockValueAt(lock, '*'), lockHashOf(lock), '"*" is the hash of the whole lock');
  assert.equal(lockValueAt(lock, 'camera.tilt'), '48', 'a number reads as canonical JSON');
  assert.equal(lockValueAt(lock, 'outline'), '{"mode":"single","token":"ink"}', 'a section reads as canonical JSON');
  assert.equal(lockValueAt(lock, 'outline.mode'), 'single', 'a string reads as it is');
  assert.equal(lockValueAt(lock, 'light'), '{"direction":"nw"}');
  assert.equal(lockValueAt(lock, 'facings'), '4');
  assert.equal(lockValueAt(lock, 'version'), '1');
  assert.equal(lockValueAt(lock, 'palette.tokens.no.such'), ABSENT, 'a token the lock lacks is ABSENT, never a color');
  assert.equal(lockValueAt(lock, 'pixel.size'), ABSENT, 'a field of the lock\'s roots that this lock lacks is ABSENT');
  assert.equal(lockValueAt({ ...lock, facings: undefined }, 'facings'), ABSENT, 'a field the lock lacks is ABSENT');
  assert.equal(lockValueAt(lock, 'palette.tokens'), JSON.stringify(Object.entries(lock.palette.tokens)), 'the whole palette keeps the lock order');
  assert.equal(lockValueAt(lock, orderPath(['stone', 'ink', 'wood'])), '["ink","wood","stone"]', 'order: the named tokens as the lock lists them');
  for (const unknown of ['nothing', 'nothing.at.all', 'camera.', '.camera', 'cameratilt', 'palette.order:{not json']) assert.equal(lockValueAt(lock, unknown), undefined, `"${unknown}" is no path of the lock: never equal to a recorded value`);
  assert.equal(lockValueAt(undefined, '*'), undefined, 'a lock that is not JSON answers nothing');
  assert.equal(lockValueAt(null, 'camera.tilt'), undefined, 'a null lock answers nothing');
}

const editLock = (project: { dir: string }, edit: (lock: any) => void) => {
  const lock = JSON.parse(readFileSync(lockFile(project), 'utf8'));
  edit(lock);
  writeFileSync(lockFile(project), `${JSON.stringify(lock, null, 2)}\n`);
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

  // Test 1: a read-set is exact when the backend reports what it read. Two stub sheets read different tokens (and both read the facings).
  const p = copyFixtures();
  const sources = nodeSourceReader(ROOT);
  const counter = { renders: 0, sheets: [] as string[] };
  const CUBE = 'props/cube.ts';
  const SPHERE = 'props/sphere.ts';
  const session = stubSession({ projectDir: p.dir, counter, reads: { [CUBE]: ['palette.tokens.wood', 'palette.tokens.woodLit', 'facings'], [SPHERE]: ['palette.tokens.stone', 'facings'] } });
  const caching = {
    cache: createRenderCache(nodeCacheStore(p.dir)),
    keyer: createKeyer({ read: sources.read, list: sources.list, projectDir: p.rel, backend: { id: 'chromium', version: 'stub' }, engine: 'engine-1' }),
  };
  /** Renders both sheets through the cache the way an export does, and says which were drawn. */
  const pass = async () => {
    counter.sheets.length = 0;
    const done: Record<string, Awaited<ReturnType<typeof renderSheet>>> = {};
    for (const sheet of [CUBE, SPHERE]) done[sheet] = await renderSheet(session, { project: p.name, sheet, options: { mockup: false, trim: false, noJson: false } }, caching, createLockStamp(sources.read, sources.list, p.rel));
    return { drawn: [...counter.sheets].sort(), cube: done[CUBE], sphere: done[SPHERE] };
  };
  const hashOf = (sheet: Awaited<ReturnType<typeof renderSheet>>) => sheet.atlas?.meta.lockHash;

  const first = await pass();
  assert.deepEqual(first.drawn, [CUBE, SPHERE], 'a first pass draws both sheets');
  assert.deepEqual(Object.keys(first.cube.reads).sort(), ['facings', 'palette.tokens.wood', 'palette.tokens.woodLit'], 'a stored sheet keeps the reads it was drawn under, not the whole lock');
  assert.ok(first.cube.atlas?.meta.lockHash && first.sphere.atlas?.meta.lockHash, 'the atlases carry a lockHash of their reads');
  const second = await pass();
  assert.deepEqual(second.drawn, [], 'a second pass draws nothing');
  assert.ok(second.cube.cached && second.sphere.cached && second.cube.backendMs === 0, 'both are hits');
  assert.ok(Buffer.from(second.cube.pages[0]).equals(Buffer.from(first.cube.pages[0])), 'a hit hands back the stored bytes');

  // A token that neither sheet reads: nothing is drawn, and no atlas moves.
  setToken(p, 'accent', '#eaa13a', '#eaa13b');
  const unread = await pass();
  assert.deepEqual(unread.drawn, [], 'a token no sheet read draws nothing');
  assert.equal(hashOf(unread.cube), hashOf(first.cube), 'the atlas of a sheet that read neither edit keeps its lockHash');
  // A token added at the front of the lock moves no value a sheet read: still nothing.
  editLock(p, (lock) => { lock.palette.tokens = { 'extra.unused': '#123456', ...lock.palette.tokens }; });
  assert.deepEqual((await pass()).drawn, [], 'an unused token at the front draws nothing');

  // A token only the cube reads: the cube is drawn again, the sphere stays a hit with the same atlas and image.
  setToken(p, 'wood', '#6c4f38', '#6c4f39');
  const woodEdit = await pass();
  assert.deepEqual(woodEdit.drawn, [CUBE], 'a token only one sheet read draws that sheet alone');
  assert.notEqual(hashOf(woodEdit.cube), hashOf(first.cube), 'the cube\'s lockHash follows the token it read');
  assert.equal(hashOf(woodEdit.sphere), hashOf(first.sphere), 'the sphere\'s lockHash does not move');
  assert.ok(woodEdit.sphere.cached && Buffer.from(woodEdit.sphere.pages[0]).equals(Buffer.from(first.sphere.pages[0])), 'the sphere\'s bytes are the stored ones');
  assert.ok(!Buffer.from(woodEdit.cube.pages[0]).equals(Buffer.from(first.cube.pages[0])), 'the cube was drawn again');

  // Editing the other sheet's token draws the other sheet; the cube, drawn under its new reads, is a hit.
  setToken(p, 'stone', '#7e7a72', '#7e7a73');
  assert.deepEqual((await pass()).drawn, [SPHERE], 'the sphere\'s token draws the sphere alone');

  // Putting a token back finds the entry stored for it again: one entry per read-set.
  setToken(p, 'wood', '#6c4f39', '#6c4f38');
  const restored = await pass();
  assert.deepEqual(restored.drawn, [], 'the cube as it was is served from what was stored for it');
  assert.equal(hashOf(restored.cube), hashOf(first.cube), 'and says the lockHash it had');

  // The order of two colors a sheet uses is part of its PNG: a sheet that asks for it is drawn again when one of them moves past the other.
  const RAMP = 'props/ramp.ts';
  const ordered = stubSession({ projectDir: p.dir, counter, reads: { [RAMP]: [orderPath(['wood', 'woodLit'])] } });
  const withOrder = async () => {
    counter.sheets.length = 0;
    await renderSheet(ordered, { project: p.name, sheet: RAMP, options: { mockup: false, trim: false, noJson: false } }, caching, createLockStamp(sources.read, sources.list, p.rel));
    return [...counter.sheets];
  };
  assert.deepEqual(await withOrder(), [RAMP], 'a sheet reading an order is drawn once');
  assert.deepEqual(await withOrder(), [], 'and then served');
  editLock(p, (lock) => { const { stone, ...rest } = lock.palette.tokens; lock.palette.tokens = { ...rest, stone }; });
  assert.deepEqual(await withOrder(), [], 'a color it does not name moving in the lock draws nothing');
  editLock(p, (lock) => { const { woodLit, ...rest } = lock.palette.tokens; lock.palette.tokens = { ...rest, woodLit }; });
  assert.deepEqual(await withOrder(), [RAMP], 'a color it names moving past another draws that sheet');

  // A field of the lock both sheets read (facings): both are drawn again. A field neither reads (outline, light, camera): nothing.
  editLock(p, (lock) => { lock.facings = 8; });
  assert.deepEqual((await pass()).drawn, [CUBE, SPHERE], 'editing a field both read draws both');
  editLock(p, (lock) => { lock.light = { direction: 'ne' }; lock.camera.tilt = 30; lock.outline.mode = 'none'; });
  assert.deepEqual((await pass()).drawn, [], 'a field no sheet read draws nothing');

  // A backend that reports no reads is stored under the whole lock: any edit of the lock draws it again.
  const coarse = stubSession({ projectDir: p.dir, counter, reads: {} });
  const whole = async () => {
    counter.sheets.length = 0;
    return renderSheet(coarse, { project: p.name, sheet: 'tiles/floor.ts', options: { mockup: false, trim: false, noJson: false } }, caching, createLockStamp(sources.read, sources.list, p.rel));
  };
  assert.deepEqual(Object.keys((await whole()).reads), ['*'], 'a render that reported nothing is stored under the whole lock');
  assert.equal((await whole()).cached, true);
  editLock(p, (lock) => { lock.light = { direction: 'sw' }; });
  assert.equal((await whole()).cached, undefined, 'and an edit of any field draws it again');
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
}

console.log('✅ style lock re-render checks passed');
