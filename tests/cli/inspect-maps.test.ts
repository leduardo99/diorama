/**
 * `npm run inspect` and the maps of a sheet (VOL-02, D-14, T-03-30): the texture memory of the sheet and its maps against the budget, the project's total, and a
 * normal map that is invalid (a pixel that is no unit normal or faces away inside the picture, a pixel outside it that is not neutral) fails the command and names the
 * sheet, the pixel and the problem. The PNGs are written by the test, so no browser is needed. Run alone with `npx tsx tests/cli/inspect-maps.test.ts`.
 */

import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { encodePng } from '../../apps/cli/png.js';
import { cli } from './helpers';

console.log('🧪 Checking the maps of npm run inspect ...\n');

const SIZE = 32;
let counter = 0;
const made: string[] = [];

/** The lock of a project with the maps asked for, and a budget in MiB when the test wants to pass it. */
const lockText = (budgetMb?: number) => JSON.stringify({
  version: 2, direction: 'volume',
  palette: { tokens: { ink: '#15131a', stone: '#8a8680' }, ramps: { stone: ['ink', 'stone'] } },
  outline: { mode: 'none' }, light: { direction: 'sw' }, camera: { tilt: 48 }, scale: { character: 80 },
  maps: { normal: true, ...(budgetMb !== undefined ? { budgetMb } : {}) }, overrides: [],
}, null, 2);

/** A project with one sheet, a disc, and the normal map of a sphere beside it, written the way the exporter will write it; `edit` can spoil the map. */
function project(options: { budgetMb?: number; edit?: (map: Uint8Array, mask: Uint8Array) => void; normal?: Buffer | null } = {}): { dir: string; png: string } {
  const dir = resolve('tests', 'fixtures', `zz-maps-${process.pid}-${counter++}`);
  made.push(dir);
  mkdirSync(join(dir, 'assets', 'props'), { recursive: true });
  writeFileSync(join(dir, 'style.lock.json'), lockText(options.budgetMb));
  const color = new Uint8Array(SIZE * SIZE * 4);
  const map = new Uint8Array(SIZE * SIZE * 4);
  const mask = new Uint8Array(SIZE * SIZE);
  const c = (SIZE - 1) / 2;
  const r = 12;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x;
    const dx = (x - c) / r;
    const dy = (c - y) / r;
    const inside = dx * dx + dy * dy <= 1;
    mask[i] = inside ? 255 : 0;
    color.set(inside ? [138, 134, 128, 255] : [0, 0, 0, 0], i * 4);
    const z = inside ? Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy)) : 1;
    const n = inside ? [dx, dy, Math.max(z, 0.05)] : [0, 0, 1];
    const len = Math.hypot(n[0], n[1], n[2]);
    map.set([...n.map((v) => Math.round(((v / len) * 0.5 + 0.5) * 255)), 255], i * 4);
  }
  options.edit?.(map, mask);
  const png = join(dir, 'assets', 'props', 'sphere.png');
  writeFileSync(png, encodePng(SIZE, SIZE, Buffer.from(color)));
  if (options.normal !== null) writeFileSync(join(dir, 'assets', 'props', 'sphere.normal.png'), options.normal ?? encodePng(SIZE, SIZE, Buffer.from(map)));
  return { dir, png };
}

const inspect = (png: string, flags = '') => cli(['inspect', png, ...(flags ? [flags] : [])]);

try {
  // Test 7: a valid map is reported, with the texture memory of the sheet and its map, and the command succeeds.
  {
    const { png } = project();
    const result = inspect(png);
    assert.equal(result.code, 0, `a valid normal map passes:\n${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /normal map: valid/, 'it says the map is valid');
    const bytes = SIZE * SIZE * 4 * 2;
    assert.match(result.stdout, new RegExp(`texture memory: ${(bytes / 1048576).toFixed(2)} MiB \\(color \\+ normal\\) of 64 MiB per sheet`), 'it prints the memory of the sheet and its map against the default budget');
    assert.match(result.stdout, /project texture memory: 0\.01 MiB in 1 sheet\b/, 'and the project total');
    const json = JSON.parse(inspect(png, '--json').stdout);
    assert.equal(json.textureMemory.bytes, bytes, 'the JSON carries the bytes');
    assert.deepEqual(json.textureMemory.maps, ['normal']);
    assert.equal(json.textureMemory.overBudget, false);
    assert.deepEqual(json.normalMap.issues, [], 'and the map has no issue');
  }

  // A sheet with no map has its color's memory, and nothing about a normal map.
  {
    const { png } = project({ normal: null });
    const result = inspect(png);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /texture memory: 0\.00 MiB \(color\) of 64 MiB per sheet/);
    assert.doesNotMatch(result.stdout, /normal map/);
  }

  // An invalid map fails: a zero-length pixel and a pixel facing away inside the picture, a normal outside it.
  {
    const { png } = project({
      edit: (map, mask) => {
        const inside = (x: number, y: number) => y * SIZE + x;
        map.set([128, 128, 128, 255], inside(16, 16) * 4);
        map.set([128, 128, 0, 255], inside(14, 16) * 4);
        assert.equal(mask[inside(0, 0)], 0);
        map.set([200, 40, 200, 255], inside(0, 0) * 4);
      },
    });
    const result = inspect(png);
    assert.equal(result.code, 1, 'an invalid normal map fails inspect');
    assert.match(result.stdout, /sphere\.normal\.png: pixel 16,16 decodes to a normal of length 0\.00\d/, 'it names the sheet\'s map, the pixel and the problem');
    assert.match(result.stdout, /\[not-unit\]/);
    assert.match(result.stdout, /sphere\.normal\.png: pixel 14,16 decodes to z -1\.000/);
    assert.match(result.stdout, /\[z-not-positive\]/);
    assert.match(result.stdout, /pixel 0,0 is outside the picture but holds 200,40,200/);
    assert.match(result.stdout, /\[not-neutral\]/);
    const json = inspect(png, '--json');
    assert.equal(json.code, 1, 'and so does --json');
    assert.deepEqual(JSON.parse(json.stdout).normalMap.issues.map((i: { code: string }) => i.code).sort(), ['not-neutral', 'not-unit', 'z-not-positive']);
  }

  // A part turned inside out is a valid map that is edge-on in its middle: a warning that names the cell, not a failure. A clean sphere says nothing.
  {
    assert.doesNotMatch(inspect(project().png).stdout, /edge-on/, 'a clean map has no edge-on warning');
    const { png } = project({
      edit: (map) => {
        // A block in the middle of the disc whose normals lie in the picture's plane: the encoded normal (0.99, 0.1, 0.05).
        for (let y = 13; y <= 18; y++) for (let x = 13; x <= 18; x++) map.set([254, 140, 134, 255], (y * SIZE + x) * 4);
      },
    });
    const result = inspect(png);
    assert.equal(result.code, 0, 'an edge-on middle is a warning, the map is still a valid map');
    assert.match(result.stdout, /⚠ normal map sphere\.normal\.png: 1 cell \(worst sheet: \d+\.\d%\) with more than 2\.5% of the surface edge-on away from the outline/);
    const json = JSON.parse(inspect(png, '--json').stdout);
    assert.equal(json.normalMap.edgeOn[0].cell, 'sheet');
    assert.ok(json.normalMap.edgeOn[0].share > 0.025);
  }

  // A sheet over the budget warns and still succeeds; the budget is the lock's.
  {
    const { png } = project({ budgetMb: 0.005 });
    const result = inspect(png);
    assert.equal(result.code, 0, 'a sheet over its budget is a warning, not a failure');
    assert.match(result.stdout, /⚠ texture memory 0\.01 MiB is over the 0\.005 MiB budget/);
    assert.equal(JSON.parse(inspect(png, '--json').stdout).textureMemory.overBudget, true);
  }

  // T-03-30: a map that declares a huge size is refused from its header, never decoded.
  {
    const huge = Buffer.from(encodePng(SIZE, SIZE, Buffer.alloc(SIZE * SIZE * 4)));
    huge.writeUInt32BE(60000, 16);
    huge.writeUInt32BE(60000, 20);
    const { png } = project({ normal: huge });
    const result = inspect(png);
    assert.equal(result.code, 1, 'a map that is too large fails');
    assert.match(result.stdout, /images of more than \d+ pixels are not read/, 'with the reason, and no stack');
    const notPng = project({ normal: Buffer.from('not a png at all, just text of some length') });
    const second = inspect(notPng.png);
    assert.equal(second.code, 1);
    assert.match(second.stdout, /it is not a PNG file/);
  }
} finally {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
}

console.log('✨ inspect maps tests passed.\n');
