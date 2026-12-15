/**
 * `npm run review ... --reference <png>` (D-03, D-27, T-03-52) and the two numbers of SV-07: a sheet is laid beside a real image of art at the height of
 * its cell, on the review's ground and with whole-number scaling, the same bytes on a second run; a reference outside the repository and the project,
 * through a symlink, that is not a PNG or that declares more than 4096 px on a side is refused with a message naming the flag, and nothing is written; and
 * the solidity and the width profile are exact on small shapes and listed per facing in the review's JSON, never as a pass or a fail.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { decodePng, encodePng } from '../../apps/cli/png.js';
import { drawnBox, pictureOf, referenceScale, shrunk, solidity, widthProfile, type Picture } from '../../apps/cli/review/images.js';
import { run } from './helpers';

console.log('🧪 Checking the review beside a reference and the SV-07 shape numbers ...\n');

const NO_VERDICT = /\b(pass|passed|fail|failed|ok|score|scored|verdict|error)\b/i;

/** A picture of one opaque color where `inside(x, y)` holds, clear elsewhere. */
function shape(width: number, height: number, inside: (x: number, y: number) => boolean): Picture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (inside(x, y)) data.set([200, 40, 30, 255], (y * width + x) * 4);
  }
  return pictureOf(width, height, data);
}
const pngOf = (picture: Picture): Buffer => encodePng(picture.width, picture.height, Buffer.from(picture.data));

// Test 4 (the numbers, exact): a rectangle is solid and its width is constant, a disc is solid, an L with thin arms is not, and a clear picture has none.
const rectangle = shape(40, 24, () => true);
assert.equal(solidity(rectangle), 1, 'a rectangle fills its hull exactly, because the hull goes round the pixels\' corners');
assert.deepEqual(widthProfile(rectangle, 8), [1, 1, 1, 1, 1, 1, 1, 1], 'a rectangle is as wide at the top as at the bottom');
const disc = shape(80, 80, (x, y) => (x - 39.5) ** 2 + (y - 39.5) ** 2 <= 36 * 36);
assert.ok(solidity(disc)! > 0.97, `a disc of radius 36 is solid: ${solidity(disc)}`);
const el = shape(60, 60, (x, y) => x < 22 || y >= 38);
const analytic = (2 * 22 * 60 - 22 * 22) / (60 * 60 - (38 * 38) / 2);
assert.ok(Math.abs(solidity(el)! - analytic) < 0.002, `an L of arms 22 wide in a box of 60 is ${analytic.toFixed(3)}: ${solidity(el)}`);
assert.ok(Math.abs(solidity(el)! - 0.75) <= 0.02, `and that is about 0.75: ${solidity(el)}`);
assert.equal(solidity(shape(8, 8, () => false)), null, 'nothing drawn has no solidity');
assert.deepEqual(widthProfile(shape(8, 8, () => false), 8), [], 'and no width');
const mannequin = shape(40, 80, (x, y) => (y < 16 ? x >= 14 && x < 26 : y < 48 ? x >= 8 && x < 32 : x >= 12 && x < 16 || x >= 24 && x < 28));
const profile = widthProfile(mannequin, 8);
assert.equal(profile.length, 8);
assert.ok(profile[0] < profile[3] && profile[7] < profile[3], `a head, a wide body and thin legs show as a width that rises and falls: ${profile}`);
assert.deepEqual(widthProfile(shape(10, 3, () => true), 8), [1, 1, 1], 'a shape shorter than the bins has one part per row');
assert.deepEqual(widthProfile(shape(10, 10, (x) => x < 5), 8), widthProfile(shape(10, 10, (x) => x < 5), 8), 'the same picture gives the same numbers');

// The reference is brought to the cell's height by a whole number only, either way.
const tall = shape(30, 100, () => true);
assert.deepEqual([referenceScale(tall, 192).direction, referenceScale(tall, 192).factor, referenceScale(tall, 192).picture.height], ['enlarged', 2, 200], '100 px to a cell of 192: twice is 200, once is 100');
assert.deepEqual([referenceScale(tall, 50).direction, referenceScale(tall, 50).factor, referenceScale(tall, 50).picture.height], ['shrunk', 2, 50], '100 px to a cell of 50: half');
assert.deepEqual([referenceScale(tall, 100).direction, referenceScale(tall, 100).factor], ['as is', 1], 'the same height is left alone');
assert.equal(referenceScale(tall, 120).factor, 1, 'a tie or a closer once keeps the smaller factor: 100 is nearer 120 than 200 is');
assert.deepEqual(drawnBox(shape(10, 10, (x, y) => x >= 2 && x < 5 && y >= 3 && y < 9)), { x: 2, y: 3, width: 3, height: 6 }, 'the drawn box leaves out the clear margin');
assert.equal(drawnBox(shape(4, 4, () => false)), null, 'a clear picture has none');
const halved = shrunk(shape(4, 4, (x) => x < 2), 2);
assert.deepEqual([...halved.data], [200, 40, 30, 255, 0, 0, 0, 0, 200, 40, 30, 255, 0, 0, 0, 0], 'a block of one color keeps it, a clear block stays clear');

const project = `zz-review-reference-${process.pid}`;
const dir = resolve('projects', project);
const rel = `projects/${project}`;
/** A folder of the system's temporary files: outside the repository, whatever the machine. */
const outside = mkdtempSync(join(tmpdir(), 'diorama-review-reference-'));

try {
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve('tests/fixtures/primitives'), dir, { recursive: true, filter: (from) => !/[\\/](assets|review|\.diorama)([\\/]|$)/.test(from) });
  const review = (args: string) => run(`npm run --silent review -- ${rel} ${args}`);
  const file = (name: string) => resolve(dir, 'review', name);
  const clean = () => rmSync(resolve(dir, 'review'), { recursive: true, force: true });

  // Test 3 first, so each refusal is shown to leave review/ untouched: nothing outside, nothing that is not a PNG, nothing past 4096 px, nothing through a symlink.
  mkdirSync(resolve(dir, 'ref'), { recursive: true });
  writeFileSync(resolve(dir, 'ref', 'notes.txt'), 'not an image\n', 'utf8');
  writeFileSync(resolve(dir, 'ref', 'wide.png'), pngOf(shape(5000, 1, () => true)));
  const elsewhere = resolve(outside, 'elsewhere.png');
  writeFileSync(elsewhere, pngOf(shape(8, 8, () => true)));
  let linked = false;
  try {
    symlinkSync(elsewhere, resolve(dir, 'ref', 'linked.png'));
    linked = true;
  } catch {
    // A system that does not allow symlinks has no such case to refuse.
  }
  const refused: [string, string, RegExp][] = [
    ['/etc/hosts', '/etc/hosts is outside', /outside the repository and the project/],
    [elsewhere, 'a PNG beside the repository', /outside the repository and the project/],
    [`${rel}/ref/notes.txt`, 'a text file', /is not a PNG/],
    [`${rel}/ref/wide.png`, 'a PNG of 5000 px', /5000x1 px, past 4096 px on a side/],
    [`${rel}/ref/missing.png`, 'a file that is not there', /is not a file that can be read/],
    [`${rel}/ref`, 'a folder', /is not a file/],
    ...(linked ? [[`${rel}/ref/linked.png`, 'a symlink out of the project', /outside the repository and the project/] as [string, string, RegExp]] : []),
  ];
  for (const [path, what, message] of refused) {
    const result = review(`props/cube --reference ${path}`);
    assert.equal(result.code, 1, `${what} is refused`);
    assert.ok(result.stderr.includes('--reference') && message.test(result.stderr), `${what}: the refusal names the flag and the reason: ${result.stderr}`);
    assert.ok(!existsSync(resolve(dir, 'review')), `${what}: nothing is written`);
  }
  writeFileSync(resolve(dir, 'ref', 'clear.png'), pngOf(shape(8, 8, () => false)));
  const clear = review(`props/cube --reference ${rel}/ref/clear.png`);
  assert.equal(clear.code, 1, 'an image with nothing drawn in it is refused');
  assert.ok(/--reference: the image has nothing drawn/.test(clear.stderr) && !existsSync(resolve(dir, 'review')), clear.stderr);
  const bare = review('props/cube --reference');
  assert.equal(bare.code, 1, 'a flag with no path is refused');
  assert.ok(/--reference needs a value/.test(bare.stderr), bare.stderr);

  // Test 1 (tracer): the first cell of the sheet beside a reference, on the review's ground, listed in the JSON. A real image has a clear margin round its art, so the
  // reference's drawn box is what is brought, by a whole number, to the drawn height of the cell; the cell itself is shown whole, as exported.
  const canvas = shape(80, 96, (x, y) => x >= 16 && x < 64 && y >= 16 && y < 80);
  writeFileSync(resolve(dir, 'ref', 'mark.png'), pngOf(canvas));
  const made = review(`props/cube --reference ${rel}/ref/mark.png --json`);
  assert.equal(made.code, 0, made.stderr);
  const doc = JSON.parse(made.stdout);
  assert.deepEqual(doc.images.map((image: { kind: string; file: string }) => [image.kind, image.file]), [['side-by-side', `${rel}/review/props/cube.reference.png`]], 'alone, the flag writes the reference image only');
  assert.ok(doc.images[0].rules.includes('J-05') || !existsSync(resolve('rules', 'J-05.json')), 'it is looked at with the rule of the side-by-side image');
  assert.ok(existsSync(file('props/cube.reference.png')) && !existsSync(file('props/cube.side-by-side.png')), 'the reference never takes the name of the sheet beside a second sheet');
  const image = decodePng(readFileSync(file('props/cube.reference.png')));
  // The note says how the reference was scaled; its art is 48x64, so the picture beside the cell is that many times as wide and high.
  const factor = Number(/(\d+) times/.exec(doc.images[0].note)?.[1]);
  assert.ok(/enlarged/.test(doc.images[0].note) && factor >= 1, `the 64 px art is enlarged to the drawn height of a 192 px cell: ${doc.images[0].note}`);
  const scaled = { picture: { width: 48 * factor, height: 64 * factor } };
  assert.ok(scaled.picture.height <= 192, 'and it fits the row of the cell');
  // The cell is 192 px wide and high; the whole is enlarged by 4, with one gap of 2 px between the cell and the reference.
  assert.deepEqual([image.width, image.height], [(192 + 2 + scaled.picture.width) * 4, 192 * 4]);
  const at = (x: number, y: number) => [0, 1, 2, 3].map((c) => image.pixels[(y * image.width + x) * 4 + c]);
  assert.deepEqual(at((192 + 2 + Math.trunc(scaled.picture.width / 2)) * 4, (192 - Math.trunc(scaled.picture.height / 2)) * 4), [200, 40, 30, 255], 'the middle of the reference is its own color, whole pixels of it');
  assert.deepEqual(at(((192 + 2) * 4) - 1, 4), at(0, 0), 'between the cell and the reference is the one ground');
  assert.equal(at((192 + 2) * 4 - 4 + 4 * scaled.picture.width + 4, 192 * 4 - 4).join(), at(0, 0).join(), 'right of the reference is the ground again');
  assert.ok(!NO_VERDICT.test(made.stdout), `the JSON carries no verdict: ${made.stdout}`);

  // Test 2: the same command twice writes the same bytes; so does a real CC0 image from the calibration set.
  const once = readFileSync(file('props/cube.reference.png'));
  assert.equal(review(`props/cube --reference ${rel}/ref/mark.png --json`).code, 0);
  assert.ok(readFileSync(file('props/cube.reference.png')).equals(once), 'the same render and reference give the same bytes on a second run');
  const real = review('props/cube --reference tests/calibration/volume/real/kenney-isometric-miniature-dungeon-barrelsStacked-S.png');
  assert.equal(real.code, 0, real.stderr);
  assert.ok(real.stdout.includes(`${rel}/review/props/cube.reference.png`) && /the reference without its clear margin(, (enlarged|shrunk) \d+ times)?/.test(real.stdout), real.stdout);
  assert.ok(!NO_VERDICT.test(real.stdout), real.stdout);
  clean();

  // With --kind the reference comes in addition to that kind.
  const both = review(`props/cube --kind silhouette --reference ${rel}/ref/mark.png`);
  assert.equal(both.code, 0, both.stderr);
  assert.ok(existsSync(file('props/cube.silhouette.png')) && existsSync(file('props/cube.reference.png')) && !existsSync(file('props/cube.gray.png')));
  clean();

  // Test 4 (the numbers in the review): the JSON lists them for every facing of the sheet; the text shows them under the silhouette image.
  const json = review('props/cube --kind silhouette --json');
  assert.equal(json.code, 0, json.stderr);
  const shapeDoc = JSON.parse(json.stdout).shape;
  assert.equal(shapeDoc.facings.length, 8, 'a prop has eight facings');
  for (const facing of shapeDoc.facings as { facing: string; solidity: number; widthProfile: number[] }[]) {
    assert.ok(typeof facing.facing === 'string' && facing.facing !== '', 'a facing is named');
    assert.ok(facing.solidity > 0 && facing.solidity <= 1, `${facing.facing}: solidity ${facing.solidity}`);
    assert.equal(facing.widthProfile.length, 8);
    assert.ok(facing.widthProfile.every((w) => w >= 0 && w <= 1));
  }
  assert.ok(!NO_VERDICT.test(json.stdout), 'the numbers are not a verdict');
  const text = review('props/cube --kind silhouette');
  assert.equal(text.code, 0, text.stderr);
  assert.equal(text.stdout.split('\n').filter((line) => /solidity \d\.\d{3}/.test(line)).length, 8, `the text names the solidity of each facing: ${text.stdout}`);
  assert.ok(!NO_VERDICT.test(text.stdout), text.stdout);
} finally {
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
}

console.log('✨ review reference passed.\n');
