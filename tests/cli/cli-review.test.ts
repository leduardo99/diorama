/**
 * `npm run review` (CHK-08, D-26, T-02-38, T-02-39, T-02-88): the seven review images of any sheet are written to the project's review/ folder from the
 * render export writes, on RGBA, are the same bytes on a second run, say where they were written and what to read about them and never a pass, a
 * fail or a score, a sheet name cannot take the output out of review/, and an image past 4096 px is left out or refused with its size.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodePng } from '../../apps/cli/png.js';
import { run } from './helpers';

console.log('🧪 Checking npm run review ...\n');

const project = `zz-review-${process.pid}`;
const big = `zz-review-big-${process.pid}`;
const dir = resolve('projects', project);
const bigDir = resolve('projects', big);
const rel = `projects/${project}`;
const NO_VERDICT = /\b(pass|passed|fail|failed|ok|score|scored|verdict|error)\b/i;
/** The seven images, in the order the command writes them. */
const KINDS = ['gray', 'silhouette', 'flipped', 'one-to-one', 'side-by-side', 'filmstrip', 'onion-skin'];

/** The fixture's code and lock as a project of its own: nothing of the repository's fixtures is written to. */
function copyFixture(to: string): void {
  cpSync(resolve('tests/fixtures/primitives'), to, { recursive: true, filter: (from) => !/[\\/](assets|review|\.diorama)([\\/]|$)/.test(from) });
}

try {
  mkdirSync(resolve('projects'), { recursive: true });
  copyFixture(dir);
  const review = (args: string) => run(`npm run --silent review -- ${rel} ${args}`);
  const file = (name: string) => resolve(dir, 'review', name);
  const sized = (name: string) => decodePng(readFileSync(file(name)));

  // Test 1 (tracer): a volume sheet gets a gray image in review/, and the command says where.
  const gray = review('props/cube --kind gray');
  assert.equal(gray.code, 0, `review must succeed on a volume project: ${gray.stderr}`);
  assert.ok(existsSync(file('props/cube.gray.png')), 'the gray image is written to review/props/cube.gray.png');
  assert.ok(gray.stdout.includes(`${rel}/review/props/cube.gray.png`), 'the command prints where it wrote the image');

  // Test 2: composited on the ground, so every pixel is a gray and opaque (RGBA, not indexed).
  const grayed = sized('props/cube.gray.png');
  assert.equal(grayed.channels, 4);
  for (let i = 0; i < grayed.width * grayed.height; i++) {
    const [r, g, b, a] = [grayed.pixels[i * 4], grayed.pixels[i * 4 + 1], grayed.pixels[i * 4 + 2], grayed.pixels[i * 4 + 3]];
    assert.ok(r === g && g === b && a === 255, `pixel ${i} of the gray image is an opaque gray`);
  }

  // Test 3: the same command a second time writes the same bytes.
  const once = readFileSync(file('props/cube.gray.png'));
  assert.equal(review('props/cube --kind gray').code, 0);
  assert.ok(readFileSync(file('props/cube.gray.png')).equals(once), 'the same render gives the same bytes on a second run');

  // A still prop: six images, and onion skin is left out because its clip has one frame. Eight directions are the rows, one frame the column.
  const cube = review('props/cube');
  assert.equal(cube.code, 0, cube.stderr);
  for (const kind of KINDS.filter((kind) => kind !== 'onion-skin')) {
    assert.ok(existsSync(file(`props/cube.${kind}.png`)), `${kind} must be written to review/props/cube.${kind}.png`);
    assert.ok(cube.stdout.includes(`${rel}/review/props/cube.${kind}.png`), `the command must print where it wrote the ${kind} image`);
  }
  assert.ok(!existsSync(file('props/cube.onion-skin.png')), 'one frame has nothing to put behind it');
  assert.ok(/Left out: onion-skin: the sheet has one frame/.test(cube.stdout), `onion skin is named as left out: ${cube.stdout}`);
  assert.ok(!NO_VERDICT.test(cube.stdout), `the output must carry no verdict: ${cube.stdout}`);
  assert.ok(cube.stdout.includes('J-01') || !existsSync(resolve('rules', 'J-01.json')), 'an image says which judgment rule asks what to look for in it');
  assert.ok(!existsSync(resolve(dir, 'assets')), 'the images go to review/, never to assets/');

  // Sizes. A cube cell is 192 px (exported at 2x); eight directions make eight rows, two clear pixels apart.
  const row = 8 * 192 + 7 * 2;
  assert.deepEqual([sized('props/cube.one-to-one.png').width, sized('props/cube.one-to-one.png').height], [192, row], 'one to one is the cells as exported, never enlarged');
  assert.deepEqual([sized('props/cube.gray.png').width, sized('props/cube.gray.png').height], [192 * 2, row * 2], 'the others are enlarged by the largest whole number from 1 to 4 that stays within 4096 px: 2, for a column of 1550 px');
  assert.deepEqual([sized('props/cube.side-by-side.png').height > 0, sized('props/cube.side-by-side.png').width > 192], [true, true], 'a second sheet of the set stands beside it');

  // The silhouette is the shape in one ink at the cell's own alpha: on the ground, every pixel is on the line from the ground to the ink.
  const silhouette = sized('props/cube.silhouette.png');
  const ink = [0x15, 0x13, 0x1a];
  const ground = [grayed.pixels[0], grayed.pixels[1], grayed.pixels[2]];
  let covered = 0;
  for (let i = 0; i < silhouette.width * silhouette.height; i++) {
    const pixel = [silhouette.pixels[i * 4], silhouette.pixels[i * 4 + 1], silhouette.pixels[i * 4 + 2]];
    // t is how far from the ground to the ink the pixel is, the same for every channel within 1.
    const t = (ground[0] - pixel[0]) / (ground[0] - ink[0]);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(pixel[c] - (ground[c] + (ink[c] - ground[c]) * t)) <= 1.5, `pixel ${i} lies on the ground-to-ink line`);
    if (t > 0.99) covered++;
  }
  assert.ok(covered > 1000, 'the shape is there, in the ink');

  // A character with a clip: all seven images, and the clip's frames in the strip and the onion skin.
  const figure = review('characters/figure/idle');
  assert.equal(figure.code, 0, figure.stderr);
  for (const kind of KINDS) assert.ok(existsSync(file(`characters/figure/idle.${kind}.png`)), `${kind} of a character clip must be written`);
  assert.ok(!/Left out/.test(figure.stdout), `nothing of the character is left out: ${figure.stdout}`);
  const cells = [8 * 192 + 7 * 2, 8 * 224 + 7 * 2];
  assert.deepEqual([sized('characters/figure/idle.one-to-one.png').width, sized('characters/figure/idle.one-to-one.png').height], cells, 'one to one has the size of the laid-out cells');
  assert.deepEqual([sized('characters/figure/idle.gray.png').width, sized('characters/figure/idle.gray.png').height], [cells[0] * 2, cells[1] * 2], 'the default zoom is the largest of 1 to 4 within 4096 px');
  assert.deepEqual([sized('characters/figure/idle.filmstrip.png').width, sized('characters/figure/idle.filmstrip.png').height], [cells[0] * 2, cells[1] * 2], 'the eight frames of the idle clip, in a row for each direction');
  assert.deepEqual([sized('characters/figure/idle.onion-skin.png').width, sized('characters/figure/idle.onion-skin.png').height], [cells[0] * 2, cells[1] * 2]);
  assert.ok(!NO_VERDICT.test(figure.stdout), figure.stdout);

  // The same input gives the same bytes (CHK-08): a second run changes no file.
  const before = KINDS.map((kind) => readFileSync(file(`characters/figure/idle.${kind}.png`)));
  assert.equal(review('characters/figure/idle').code, 0);
  KINDS.forEach((kind, i) => assert.ok(readFileSync(file(`characters/figure/idle.${kind}.png`)).equals(before[i]), `${kind} must be the same bytes on a second run`));

  // --clip names a clip of the sheet; an explicit --zoom that passes 4096 px is refused with the size, and writes nothing.
  assert.equal(review('characters/figure/idle --kind filmstrip --clip idle').code, 0, 'a clip the sheet declares');
  assert.ok(/declares no clip "nope"/.test(review('characters/figure/idle --kind filmstrip --clip nope').stderr));
  rmSync(resolve(dir, 'review'), { recursive: true, force: true });
  const tooBig = review('characters/figure/idle --zoom 3');
  assert.equal(tooBig.code, 1, 'a zoom past the limit is refused');
  assert.ok(/4650x5418/.test(tooBig.stderr) && /4096/.test(tooBig.stderr), `the refusal names the size: ${tooBig.stderr}`);
  assert.ok(!existsSync(resolve(dir, 'review')), 'a refused zoom writes nothing');
  assert.equal(review('characters/figure/idle --kind one-to-one --zoom 16').code, 0, 'one to one is never enlarged, so no zoom can pass the limit');

  // A sheet can be put beside another one by name; a sheet is not put beside itself.
  const versus = review('props/cube --with tiles/floor --kind side-by-side');
  assert.equal(versus.code, 0, versus.stderr);
  assert.equal(review('props/cube --with props/cube --kind side-by-side').code, 1, 'a sheet is not put beside itself');

  // An image past 4096 px even at 1 is left out with its size and what narrows it; the others are still written (a project exported at 4x, 30 frames of 192 px).
  copyFixture(bigDir);
  writeFileSync(resolve(bigDir, 'diorama.config.json'), `${JSON.stringify({ scale: 4 })}\n`, 'utf8');
  const wide = run(`npm run --silent review -- projects/${big} tiles/floor`);
  assert.equal(wide.code, 0, wide.stderr);
  assert.ok(/Left out: gray: the image would be 5818x144 px, past 4096 px on a side even at 1; narrow it with --clip/.test(wide.stdout), `the size and the way to narrow it are printed: ${wide.stdout}`);
  assert.ok(/npm run contact/.test(wide.stdout) && /--rows/.test(wide.stdout) && /--frames/.test(wide.stdout));
  assert.ok(!existsSync(resolve(bigDir, 'review', 'tiles', 'floor.gray.png')) && !existsSync(resolve(bigDir, 'review', 'tiles', 'floor.one-to-one.png')), 'an image that does not fit is not written');
  assert.ok(existsSync(resolve(bigDir, 'review', 'tiles', 'floor.side-by-side.png')), 'the images that fit are');
  assert.ok(!NO_VERDICT.test(wide.stdout), wide.stdout);

  // Refusals (T-02-38): a name that is not one of the project's own sheets, a kind that is not a review image, a zoom that is not a whole number.
  const escape = review('../src/shapes');
  assert.equal(escape.code, 1, 'a path out of sheets/ is not a sheet');
  assert.ok(/no sheet/.test(escape.stderr), escape.stderr);
  assert.ok(!existsSync(resolve(dir, 'src', 'shapes.gray.png')) && !existsSync(resolve(dir, 'review', '..', 'shapes.gray.png')), 'nothing was written outside review/');
  assert.equal(review('props/cube --with ../src/shapes').code, 1, '--with is held to the same rule');
  assert.ok(/is not a review image/.test(review('props/cube --kind sepia').stderr));
  assert.ok(/whole number from 1 to 16/.test(review('props/cube --zoom 0').stderr));
  assert.ok(/whole number from 1 to 16/.test(review('props/cube --zoom 2.5').stderr));
  assert.equal(run('npm run --silent review -- nope props/cube').code, 1, 'an unknown project is refused');
  assert.equal(run(`npm run --silent review -- ${rel}`).code, 1, 'a sheet is required');

  // Everything written is under review/ and is a PNG.
  const written = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? written(resolve(folder, entry.name)) : [resolve(folder, entry.name)]));
  assert.ok(written(resolve(dir, 'review')).every((path) => path.endsWith('.png')), 'review/ holds images only');
} finally {
  rmSync(dir, { recursive: true, force: true });
  rmSync(bigDir, { recursive: true, force: true });
}

console.log('✨ review command passed.\n');
