/**
 * LOCK-03 for Chromium sheets (D-32, D-38): a sheet that draws from the style lock is stored in the render cache with the hash of
 * the whole lock (`'*'`), so editing one token re-renders the project's sheets on the next export, and a project whose lock did not
 * change stays a hit. `style.lock.json` is not part of a sheet's import closure (apps/cli/render/closure.ts), so without that
 * read-set an edit of the lock would be served from the cache with no warning.
 *
 * A pixel sheet's read-set is exact (plan 02-08, LOCK-03): the tokens and fields its drawing read, so editing a token it did not read
 * leaves its cache entry, its atlas and its image as they were, and editing one it did read re-renders it alone. `lockValueAt` is the
 * one resolver every reader of a read-set uses.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { ABSENT, createLockReads, lockHashOf, lockValueAt, orderPath } from '../../apps/cli/render/lock-hash.js';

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
  const lock = JSON.parse(readFileSync(resolve('tests/fixtures/pixel/style.lock.json'), 'utf8'));
  assert.equal(lockValueAt(lock, 'palette.tokens.neutral.1'), '#35333b', 'a token (its name holds a dot) reads as its color');
  assert.equal(lockValueAt(lock, '*'), lockHashOf(lock), '"*" is the hash of the whole lock');
  assert.equal(lockValueAt(lock, 'pixel.size'), '32', 'a number reads as canonical JSON');
  assert.equal(lockValueAt(lock, 'outline'), '{"mode":"selective","token":"neutral.0"}', 'a section reads as canonical JSON');
  assert.equal(lockValueAt(lock, 'outline.mode'), 'selective', 'a string reads as it is');
  assert.equal(lockValueAt(lock, 'light'), '{"direction":"nw"}');
  assert.equal(lockValueAt(lock, 'facings'), '4');
  assert.equal(lockValueAt(lock, 'version'), '1');
  assert.equal(lockValueAt(lock, 'palette.tokens.no.such'), ABSENT, 'a token the lock lacks is ABSENT, never a color');
  assert.equal(lockValueAt({ ...lock, facings: undefined }, 'facings'), ABSENT, 'a field the lock lacks is ABSENT');
  assert.equal(lockValueAt(lock, 'palette.tokens'), JSON.stringify(Object.entries(lock.palette.tokens)), 'the whole palette keeps the lock order');
  assert.equal(lockValueAt(lock, orderPath(['red.1', 'neutral.0', 'amber.0'])), '["neutral.0","red.1","amber.0"]', 'order: the named tokens as the lock lists them');
  for (const unknown of ['nothing', 'nothing.at.all', 'pixel.', '.pixel', 'pixelsize', 'palette.order:{not json']) assert.equal(lockValueAt(lock, unknown), undefined, `"${unknown}" is no path of the lock: never equal to a recorded value`);
  assert.equal(lockValueAt(undefined, '*'), undefined, 'a lock that is not JSON answers nothing');
  assert.equal(lockValueAt(null, 'pixel.size'), undefined);
}

const PIXEL = 'tests/fixtures/pixel';
const pixelCopies: string[] = [];

/** A copy of the pixel fixtures with two sheets that read different tokens, and the same `style.size`. */
function copyPixel(): { name: string; dir: string; rel: string } {
  const name = `zz-lock-pixel-${process.pid}-${copies++}`;
  const dir = resolve('projects', name);
  pixelCopies.push(dir);
  mkdirSync(resolve('projects'), { recursive: true });
  // The test's project is the two sheets it writes below: the fixture's other sheets (the emblem, the ground tile, the spark, the torch, the figure) are not copied.
  cpSync(resolve(PIXEL), dir, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)|[\\/]sheets[\\/](sprites|tiles|effects|characters)([\\/]|$)|[\\/]sheets[\\/]props[\\/]torch\.ts$/.test(source) });
  const sheet = (id: string, tokens: [string, string, string]) => `import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

export const ${id} = definePixelAsset({
  lock,
  width: 8,
  height: 8,
  pivot: { x: 4, y: 7 },
  render({ rect, style }) {
    if (style.size === undefined) throw new Error('the lock has no pixel.size');
    rect(0, 0, 8, 8, '${tokens[0]}');
    rect(1, 1, 6, 6, '${tokens[1]}');
    rect(2, 2, 2, 2, '${tokens[2]}');
  },
});
`;
  writeFileSync(join(dir, 'src', 'crate.ts'), sheet('crate', ['neutral.0', 'amber.1', 'amber.2']));
  writeFileSync(join(dir, 'src', 'chest.ts'), sheet('chest', ['neutral.0', 'blue.1', 'blue.2']));
  writeFileSync(join(dir, 'sheets', 'props', 'chest.ts'), "export { chest as default } from '../../src/chest';\n");
  return { name, dir, rel: `projects/${name}` };
}

const editLock = (project: { dir: string }, edit: (lock: any) => void) => {
  const lock = JSON.parse(readFileSync(lockFile(project), 'utf8'));
  edit(lock);
  writeFileSync(lockFile(project), `${JSON.stringify(lock, null, 2)}\n`);
};
const atlasHash = (project: { dir: string }, sheet: string): string => JSON.parse(readFileSync(join(project.dir, 'assets', 'props', `${sheet}.json`), 'utf8')).meta.lockHash;
const bytesOf = (project: { dir: string }, file: string): Buffer => readFileSync(join(project.dir, 'assets', 'props', file));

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
  // Test 1: a pixel sheet's read-set is exact. Two sheets read different tokens (and both read pixel.size).
  const p = copyPixel();
  assert.deepEqual(exportOf(p.rel).cache, { hits: 0, misses: 2 }, 'a first export draws both pixel sheets');
  assert.deepEqual(exportOf(p.rel).cache, { hits: 2, misses: 0 }, 'a second export draws nothing');
  const [crateHash, chestHash] = [atlasHash(p, 'crate'), atlasHash(p, 'chest')];
  const [crateImage, chestImage, chestAtlas] = [bytesOf(p, 'crate.png'), bytesOf(p, 'chest.png'), bytesOf(p, 'chest.json')];

  // A token that neither sheet reads: nothing re-renders, and no file changes.
  setToken(p, 'violet.0', '#56325e', '#56325f');
  assert.deepEqual(exportOf(p.rel).cache, { hits: 2, misses: 0 }, 'a token no sheet read re-renders nothing');
  // A token added at the front of the lock moves no index a sheet read: still nothing.
  editLock(p, (lock) => { lock.palette.tokens = { 'extra.unused': '#123456', ...lock.palette.tokens }; });
  assert.deepEqual(exportOf(p.rel).cache, { hits: 2, misses: 0 }, 'an unused token at the front re-renders nothing');
  assert.equal(atlasHash(p, 'crate'), crateHash, 'the atlas of a sheet that read neither edit keeps its lockHash');
  assert.ok(bytesOf(p, 'crate.png').equals(crateImage) && bytesOf(p, 'chest.png').equals(chestImage), 'no image changed');

  // A token only the crate reads: the crate re-renders, the chest stays a hit with the same atlas and image.
  setToken(p, 'amber.2', '#d8aa3d', '#d8aa3e');
  assert.deepEqual(exportOf(p.rel).cache, { hits: 1, misses: 1 }, 'a token only one sheet read re-renders that sheet alone');
  assert.notEqual(atlasHash(p, 'crate'), crateHash, 'the crate\'s lockHash follows the token it read');
  assert.equal(atlasHash(p, 'chest'), chestHash, 'the chest\'s lockHash does not move');
  assert.ok(bytesOf(p, 'chest.png').equals(chestImage) && bytesOf(p, 'chest.json').equals(chestAtlas), 'the chest\'s files are the same bytes');
  assert.ok(!bytesOf(p, 'crate.png').equals(crateImage), 'the crate drew its edited color');

  // The order of two colors a sheet uses is part of its PNG: moving one of them re-renders that sheet only.
  editLock(p, (lock) => { const { 'amber.1': moved, ...rest } = lock.palette.tokens; lock.palette.tokens = { ...rest, 'amber.1': moved }; });
  assert.deepEqual(exportOf(p.rel).cache, { hits: 1, misses: 1 }, 'a color a sheet uses moving in the lock re-renders that sheet alone');
  assert.equal(atlasHash(p, 'chest'), chestHash, 'the chest is still the chest');

  // A field of the lock a sheet reads: both read pixel.size, so both re-render.
  editLock(p, (lock) => { lock.pixel.size = 48; });
  assert.deepEqual(exportOf(p.rel).cache, { hits: 0, misses: 2 }, 'editing pixel.size re-renders both sheets that read it');
  // Fields the backend itself reads: the scales.
  editLock(p, (lock) => { lock.pixel.displayScale = 4; });
  assert.deepEqual(exportOf(p.rel).cache, { hits: 0, misses: 2 }, 'editing pixel.displayScale re-renders both');
  assert.equal(JSON.parse(readFileSync(join(p.dir, 'assets', 'props', 'chest.json'), 'utf8')).meta.displayScale, 4, 'and the atlas says so');
  editLock(p, (lock) => { lock.pixel.exportScale = 2; });
  assert.deepEqual(exportOf(p.rel).cache, { hits: 0, misses: 2 }, 'editing pixel.exportScale re-renders both');
  // A field no sheet reads (the outline, the light, the camera): nothing.
  editLock(p, (lock) => { lock.light = { direction: 'ne' }; lock.camera.tilt = 30; lock.outline.mode = 'none'; });
  assert.deepEqual(exportOf(p.rel).cache, { hits: 2, misses: 0 }, 'a field no sheet read re-renders nothing');
} finally {
  for (const dir of [...created, ...pixelCopies]) rmSync(dir, { recursive: true, force: true });
}

console.log('✅ style lock re-render checks passed');
