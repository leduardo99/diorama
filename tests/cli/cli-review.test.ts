/**
 * `npm run review` (CHK-08, D-26, T-02-38, T-02-39): the seven review images of a pixel sheet are written to the project's review/ folder from the
 * render export writes, are the same bytes on a second run, say where they were written and what to read about them and never a pass, a fail or a
 * score, and a sheet name cannot take the output out of review/.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodePng } from '../../apps/cli/png.js';
import { run } from './helpers';

console.log('🧪 Checking npm run review ...\n');

const project = `zz-review-${process.pid}`;
const dir = resolve('projects', project);
const rel = `projects/${project}`;
const NO_VERDICT = /\b(pass|passed|fail|failed|ok|score|scored|verdict|error)\b/i;

try {
  // The pixel fixture's code and lock, as a project of its own: nothing of the repository's fixtures is written to.
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve('tests/fixtures/pixel'), dir, { recursive: true, filter: (from) => !/[\\/](assets|review|\.diorama)([\\/]|$)/.test(from) });
  const review = (args: string) => run(`npm run --silent review -- ${rel} ${args}`);
  const file = (name: string) => resolve(dir, 'review', name);

  // Test 2: one command writes the seven images of the chest, says where, and prints no verdict.
  const all = review('props/chest');
  assert.equal(all.code, 0, `review must succeed: ${all.stderr}`);
  const kinds = ['gray', 'silhouette', 'flipped', 'one-to-one', 'side-by-side', 'filmstrip', 'onion-skin'];
  for (const kind of kinds) {
    assert.ok(existsSync(file(`props/chest.${kind}.png`)), `${kind} must be written to review/props/chest.${kind}.png`);
    assert.ok(all.stdout.includes(`${rel}/review/props/chest.${kind}.png`), `the command must print where it wrote the ${kind} image`);
  }
  assert.ok(!NO_VERDICT.test(all.stdout), `the output must carry no verdict: ${all.stdout}`);
  assert.ok(existsSync(resolve(dir, 'review')) && !existsSync(resolve(dir, 'assets', 'props', 'chest.gray.png')), 'the images go to review/, never to assets/');
  assert.ok(all.stdout.includes('J-01') || !existsSync(resolve('rules', 'J-01.json')), 'an image says which judgment rule asks what to look for in it');

  // The images are the sheet's own pixels. At zoom 1: one to one is the six 16 px cells and the gaps; the silhouette has two colors; the gray has only grays.
  const flat = review('props/chest --zoom 1');
  assert.equal(flat.code, 0);
  const sized = (name: string) => { const d = decodePng(readFileSync(file(name))); return { w: d.width, h: d.height, d }; };
  assert.deepEqual([sized('props/chest.one-to-one.png').w, sized('props/chest.one-to-one.png').h], [6 * 16 + 5 * 2, 16], 'six cells of 16 with 2 clear pixels between');
  const silhouetteColors = new Set<number>();
  const silhouette = sized('props/chest.silhouette.png').d;
  for (let i = 0; i < silhouette.width * silhouette.height; i++) silhouetteColors.add(silhouette.pixels.readUIntBE(i * 4, 3));
  assert.equal(silhouetteColors.size, 2, 'a silhouette is one ink on one ground');
  const grayed = sized('props/chest.gray.png').d;
  for (let i = 0; i < grayed.width * grayed.height; i++) assert.ok(grayed.pixels[i * 4] === grayed.pixels[i * 4 + 1] && grayed.pixels[i * 4 + 1] === grayed.pixels[i * 4 + 2], 'every pixel of the gray image is a gray');
  const onion = sized('props/chest.onion-skin.png');
  assert.deepEqual([onion.w, onion.h], [4 * 16 + 3 * 2, 16], 'the four frames of the opening clip, each with its neighbours behind it');
  const strip = sized('props/chest.filmstrip.png');
  assert.deepEqual([strip.w, strip.h], [6 * 16 + 5 * 2, 16], 'the closed state, the four frames and the open state');
  assert.deepEqual([sized('props/chest.side-by-side.png').w, sized('props/chest.side-by-side.png').h], [2 * 16 + 2, 16]);
  assert.equal(sized('props/chest.gray.png').d.pixels.length > 0, true);

  // The same input gives the same bytes (CHK-08): a second run changes no file.
  const before = kinds.map((kind) => readFileSync(file(`props/chest.${kind}.png`)));
  const again = review('props/chest --zoom 1');
  assert.equal(again.code, 0);
  kinds.forEach((kind, i) => assert.ok(readFileSync(file(`props/chest.${kind}.png`)).equals(before[i]), `${kind} must be the same bytes on a second run`));

  // One image, and the default zoom: the one-to-one image is never enlarged, the others are enlarged 4 times.
  const one = review('props/torch --kind filmstrip');
  assert.equal(one.code, 0, one.stderr);
  assert.ok(existsSync(file('props/torch.filmstrip.png')) && !existsSync(file('props/torch.gray.png')), 'only the image asked for');
  assert.deepEqual([sized('props/torch.filmstrip.png').w, sized('props/torch.filmstrip.png').h], [4 * 16 * 4 + 3 * 2 * 4, 16 * 4], 'the four frames of the flicker, enlarged 4 times');
  assert.equal(review('props/torch --kind onion-skin').code, 0, 'a loop has an onion skin');
  assert.ok(!NO_VERDICT.test(one.stdout));

  // A sheet of one frame has no onion skin, and says so instead of writing one; a partner for the side by side is named with --with.
  const crate = review('props/crate');
  assert.equal(crate.code, 0, crate.stderr);
  assert.ok(!existsSync(file('props/crate.onion-skin.png')) && /Left out: onion-skin/.test(crate.stdout), 'one frame has nothing to put behind it');
  const versus = review('props/chest --with effects/spark --kind side-by-side');
  assert.equal(versus.code, 0, versus.stderr);
  assert.equal(review('props/chest --with props/chest --kind side-by-side').code, 1, 'a sheet is not put beside itself');

  // Refusals (T-02-38): a name that is not one of the project's own sheets, a kind that is not a review image, a zoom that is not a whole number, a clip that does not exist.
  const escape = review('../src/torch');
  assert.equal(escape.code, 1, 'a path out of sheets/ is not a sheet');
  assert.ok(/no sheet/.test(escape.stderr), escape.stderr);
  assert.ok(!existsSync(resolve(dir, 'src', 'torch.gray.png')) && !existsSync(resolve(dir, 'review', '..', 'torch.gray.png')), 'nothing was written outside review/');
  assert.equal(review('props/chest --with ../src/chest').code, 1, '--with is held to the same rule');
  assert.ok(/is not a review image/.test(review('props/chest --kind sepia').stderr));
  assert.ok(/whole number from 1 to 16/.test(review('props/chest --zoom 0').stderr));
  assert.ok(/whole number from 1 to 16/.test(review('props/chest --zoom 2.5').stderr));
  assert.ok(/declares no clip "nope"/.test(review('props/chest --kind filmstrip --clip nope').stderr));
  assert.ok(/not a pixel project/.test(run('npm run --silent review -- examples/soulkeeper characters/hero/idle').stderr), 'a project that is not pixel art is sent to contact');
  assert.equal(run('npm run --silent review -- nope props/chest').code, 1, 'an unknown project is refused');
  assert.equal(run(`npm run --silent review -- ${rel}`).code, 1, 'a sheet is required');

  // Everything written is under review/.
  const written = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? written(resolve(folder, entry.name)) : [resolve(folder, entry.name)]));
  assert.ok(written(resolve(dir, 'review')).every((path) => path.endsWith('.png')), 'review/ holds images only');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('✨ review command passed.\n');
