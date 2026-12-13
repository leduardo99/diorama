/**
 * The exact pixel checks of the second group (PX-05, PX-06, PX-10, OL-01, OL-02 judge a sheet; CL-02, CL-04 judge the lock): what each finds, where it
 * stops finding (a value equal to its threshold passes), that the numbers the code uses are the numbers of the rule files, and that the
 * pixels the outline pass draws never fail the checks that judge a line (the pass and the checks are one reading of the outline).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRng } from '@diorama/core/random';
import { parseColor } from '@diorama/core/color';
import type { CheckInput } from '@diorama/core/checks';
import {
  doubles, IndexedBuffer, nearDuplicateFindings, nearDuplicates, nearPairs, orphans, outline, outlineLight, outlineThickness, protrusions,
  rampOrder, rampOrderFindings, THRESHOLDS, badRampSteps, type LightSource,
} from '@diorama/pixel';
import { runLockChecks } from '../../apps/cli/checks.js';

console.log('🧪 Checking the exact pixel checks ...\n');

const ROOT = resolve(import.meta.dirname, '..', '..');
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8'));
const GOOD = read('tests/fixtures/pixel/style.lock.json');

/** The thresholds the code uses are the numbers of the rule files: a rule cannot say one thing and the check do another (T-02-32). */
for (const [id, value] of Object.entries(THRESHOLDS)) {
  const rule = read(`rules/${id}.json`);
  assert.equal(rule.threshold, value, `${id}: the threshold of the rule file and the one of the check are one number`);
  assert.equal(typeof rule.threshold, 'number', `${id}: the threshold is a number`);
}

type Lock = Record<string, any>;

/** The lock of the good fixture with another outline mode and light. */
function lockWith(mode: 'none' | 'single' | 'selective', light = 'nw'): Lock {
  return { ...GOOD, outline: { mode, token: 'neutral.0' }, light: { direction: light } };
}

/** A one cell sheet from rows of letters: `.` is clear and each other letter is a token by the legend. */
function sheet(rows: string[], legend: Record<string, string>, lock: Lock, scale = 1): CheckInput {
  const height = rows.length * scale;
  const width = rows[0].length * scale;
  const pixels = new Uint8Array(width * height * 4);
  rows.forEach((row, y) => [...row].forEach((letter, x) => {
    if (letter === '.') return;
    const token = legend[letter];
    assert.ok(token, `the legend names ${letter}`);
    const { r, g, b } = parseColor(lock.palette.tokens[token]);
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) pixels.set([r, g, b, 255], ((y * scale + dy) * width + x * scale + dx) * 4);
  }));
  return { sheet: 'props/probe', width, height, scale, pixels, indices: null, palette: null, cells: [{ index: 0, frame: 0, x: 0, y: 0, width, height }], atlas: null, lock };
}

const LEGEND = { o: 'neutral.0', f: 'amber.1', l: 'amber.2', d: 'amber.0', h: 'neutral.5' };

// PX-05: a lone pixel is one finding on its cell; two touching pixels, a diagonal touch and a highlight color are not orphans.
{
  const lock = lockWith('none');
  const lone = orphans.run(sheet(['......', '.ff...', '.ff..f', '......'], LEGEND, lock));
  assert.deepEqual(lone.map((found) => [found.rule, found.cell, found.x, found.y, found.measured, found.threshold]), [['PX-05', 0, 5, 2, 1, THRESHOLDS['PX-05']]], 'the lone pixel is found at its place, once per cell');
  const two = orphans.run(sheet(['f.f.f', '.....', '.f.f.', '.....'], LEGEND, lock));
  assert.equal(two.length, 1, 'many orphans are one finding on the cell');
  assert.match(two[0].hint, /^5 lone pixels/, 'the hint counts them');
  assert.deepEqual(orphans.run(sheet(['f.', '.f'], LEGEND, lock)), [], 'two pixels that touch at a corner are joined');
  assert.deepEqual(orphans.run(sheet(['ff..', '....'], LEGEND, lock)), [], 'two pixels side by side are not lone');
  assert.deepEqual(orphans.run(sheet(['ff..', '...h'], LEGEND, lock)), [], 'a pixel of a highlight token is a highlight, not an orphan');
  assert.deepEqual(orphans.run(sheet(['....', '....'], LEGEND, lock)), [], 'a clear cell has none');
  assert.equal(orphans.run(sheet(['.ff.', '....', '..f.'], LEGEND, lock, 2)).length, 1, 'at scale 2 the art pixel is read once and the position is in art pixels');
  assert.deepEqual(orphans.run(sheet(['.ff.', '....', '..f.'], LEGEND, lock, 2)).map((found) => [found.x, found.y]), [[2, 2]]);
}

// PX-06: an L shaped bend of the outline is a double; a corner touch and the corner of a rectangle are not. Which pixels are the line depends on the lock.
{
  const single = lockWith('single');
  const L = ['.........', '.oo......', '..oo.....', '...oo....', '....oo...', '.........'];
  const found = doubles.run(sheet(L, LEGEND, single));
  assert.equal(found.length, 1, 'one finding for the cell');
  assert.equal(found[0].measured, 6, 'it counts the doubles of the cell');
  assert.equal(found[0].threshold, 0);
  assert.deepEqual([found[0].x, found[0].y], [2, 1], 'at the first in reading order');
  assert.deepEqual(doubles.run(sheet(['.o....', '..o...', '...o..', '....o.'], LEGEND, single)), [], 'a line that touches corner to corner has none');
  assert.deepEqual(doubles.run(sheet(['......', '.oooo.', '.o..o.', '.o..o.', '.oooo.', '......'], LEGEND, single)), [], 'the corner of a rectangle, both arms straight for 2 or more, is a real corner');
  assert.deepEqual(doubles.run(sheet(L, LEGEND, lockWith('none'))), [], 'with no outline there is no line to judge');
  assert.deepEqual(doubles.run(sheet(L, LEGEND, { ...single, outline: { mode: 'single' } })), [], 'a single outline with no token has no line to judge');
  assert.deepEqual(doubles.run(sheet(L.map((row) => row.replace(/o/g, 'f')), LEGEND, single)), [], 'single mode judges the pixels of the outline token only');
  assert.deepEqual(doubles.run(sheet(['f'], LEGEND, lockWith('selective'))), [], 'a picture with no edge to judge is clean');
}

// PX-10: a part one pixel wide and longer than the threshold, fixed at one end only; a run at the threshold passes.
{
  const lock = lockWith('none');
  const body = ['.....f....', '.....f....', '.....f....', '..ffffff..', '..ffffff..', '..ffffff..', '..ffffff..', '..........'];
  const found = protrusions.run(sheet(body, LEGEND, lock));
  assert.deepEqual(found.map((f) => [f.rule, f.x, f.y, f.measured, f.threshold]), [['PX-10', 5, 0, 3, THRESHOLDS['PX-10']]], 'a stalk of 3 sticks out of the body: measured 3, threshold 2');
  const exactly = body.map((row, y) => (y === 0 ? '..........' : row));
  assert.deepEqual(protrusions.run(sheet(exactly, LEGEND, lock)), [], 'a run equal to the threshold passes');
  const sideways = ['..........', '.ffffff...', '.ffffff...', '.fffffffff', '.ffffff...', '..........'];
  assert.equal(protrusions.run(sheet(sideways, LEGEND, lock)).length, 1, 'a part that sticks out sideways is found as well');
  const thick = ['..........', '.ffffffff.', '.ffffffff.', '.ffffffff.', '..........'];
  assert.deepEqual(protrusions.run(sheet(thick, LEGEND, lock)), [], 'a part two pixels wide is not a protrusion');
  const bar = ['.........', '.fffff...', '.........'];
  assert.deepEqual(protrusions.run(sheet(bar, LEGEND, lock)), [], 'a line fixed at neither end is a line, not a part that sticks out');
}

// OL-01: an outline is one pixel thick; a 2 x 2 block of the line color facing open space is not.
{
  const ring = ['........', '.oooooo.', '.offffo.', '.offffo.', '.oooooo.', '........'];
  assert.deepEqual(outlineThickness.run(sheet(ring, LEGEND, lockWith('single'))), [], 'a ring of one pixel passes');
  const thick = ['..........', '.oooooooo.', '.oooooooo.', '.ooffffoo.', '.ooffffoo.', '.oooooooo.', '.oooooooo.', '..........'];
  const found = outlineThickness.run(sheet(thick, LEGEND, lockWith('single')));
  assert.deepEqual(found.map((f) => [f.rule, f.x, f.y, f.measured, f.threshold]), [['OL-01', 1, 1, 2, THRESHOLDS['OL-01']]], 'two pixels thick is measured 2, threshold 1');
  assert.deepEqual(outlineThickness.run(sheet(thick, LEGEND, lockWith('none'))), [], 'with no outline there is nothing to judge');
  const fill = ['......', '.ffff.', '.ffff.', '.ffff.', '......'];
  assert.deepEqual(outlineThickness.run(sheet(fill, LEGEND, lockWith('single'))), [], 'single mode judges the outline token only, not the fill');
  assert.ok(outlineThickness.run(sheet(fill, LEGEND, lockWith('selective'))).length > 0, 'selective mode judges every color of the edge');
  const wide = ['........', '.oooooo.', '........'];
  assert.deepEqual(outlineThickness.run(sheet(wide, LEGEND, lockWith('single'))), [], 'a line one pixel thick passes however long');
}

// OL-02: with a selective outline the line facing the light is lighter than its fill and the one facing away is darker; the lean must not be below 0.
{
  const right = ['.......', '..lll...', '.lfffd..', '.lfffd..', '.lfffd..', '..ddd...', '.......'];
  assert.deepEqual(outlineLight.run(sheet(right, LEGEND, lockWith('selective'))), [], 'a line that follows the light (nw) passes');
  const wrong = ['.......', '..ddd...', '.dfffl..', '.dfffl..', '.dfffl..', '..lll...', '.......'];
  const found = outlineLight.run(sheet(wrong, LEGEND, lockWith('selective')));
  assert.equal(found.length, 1, 'one finding per cell');
  assert.equal(found[0].rule, 'OL-02');
  assert.ok(found[0].measured < THRESHOLDS['OL-02'], 'the lean is negative');
  assert.deepEqual(outlineLight.run(sheet(wrong, LEGEND, lockWith('selective', 'se'))), [], 'the same picture follows a light from the south east');
  assert.deepEqual(outlineLight.run(sheet(wrong, LEGEND, lockWith('single'))), [], 'only a selective outline is judged');
  assert.deepEqual(outlineLight.run(sheet(['.....', '.fff.', '.fff.', '.fff.', '.....'], LEGEND, lockWith('selective'))), [], 'a line of the fill color has no lean to judge');
  assert.deepEqual(outlineLight.run(sheet(['.......', '..ooo..', '.offfo.', '.offfo.', '.offfo.', '..ooo..', '.......'], LEGEND, lockWith('selective'))), [], 'a line of the outline token is the token where the ramp ends: not judged');
}

// CL-02 and CL-04 judge the lock: one finding per ramp, and per pair.
{
  assert.deepEqual(rampOrderFindings(GOOD), [], 'the good lock has ramps that get lighter at every step');
  const swapped = structuredClone(GOOD);
  swapped.palette.ramps.amber = ['amber.0', 'amber.2', 'amber.1', 'amber.3'];
  const out = rampOrderFindings(swapped);
  assert.equal(out.length, 1, 'one finding for the ramp');
  assert.deepEqual([out[0].rule, out[0].sheet, out[0].cell, out[0].frame, out[0].x, out[0].y], ['CL-02', 'style.lock.json', 0, 0, 0, 0], 'it is reported on the lock file, at 0,0');
  assert.match(out[0].hint, /amber\.1/, 'the hint names the tokens');
  assert.equal(badRampSteps(swapped).length, 1);
  const tied = structuredClone(GOOD);
  tied.palette.tokens['neutral.2'] = tied.palette.tokens['neutral.1'];
  assert.equal(rampOrderFindings(tied).length, 1, 'two steps of one lightness are a step that does not get lighter');
  assert.equal(rampOrder.scope, 'lock');
  assert.equal(nearDuplicates.scope, 'lock');

  assert.deepEqual(nearDuplicateFindings(GOOD), [], 'the good lock has no two colors too close');
  const near = structuredClone(GOOD);
  near.palette.tokens['neutral.2'] = '#36343c';
  near.palette.tokens['neutral.1'] = '#35333b';
  const pairs = nearPairs(near);
  assert.equal(pairs.length, 1);
  assert.ok(pairs[0].distance < THRESHOLDS['CL-04']);
  const found = nearDuplicateFindings(near);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].rule, found[0].sheet, found[0].measured < found[0].threshold], ['CL-04', 'style.lock.json', true]);
  // Two grays one byte apart are one pair too close; ten bytes apart they are not.
  // The boundary of CHK-01: a pair at exactly the limit passes, a pair under it is found. A hex color cannot sit at 0.02, so the limit is moved to the pair's own distance.
  const d = pairs[0].distance;
  assert.deepEqual(nearPairs(near, d), [], 'a pair at the limit is not near');
  assert.equal(nearPairs(near, d + 1e-9).length, 1, 'a pair under the limit is');
  const step = badRampSteps(swapped)[0];
  assert.equal(badRampSteps(swapped, step.gain).length, 1, 'a gain at the limit does not get lighter: the step is found (the rule says at or below)');
  assert.equal(badRampSteps(swapped, step.gain - 1e-9).length, 0, 'a gain above the limit passes');
  const pairLock = (a: string, b: string): Lock => ({ palette: { tokens: { 'g.0': a, 'g.1': b }, ramps: { g: ['g.0', 'g.1'] } } });
  assert.equal(nearDuplicateFindings(pairLock('#808080', '#818181')).length, 1, 'one byte apart is too close');
  assert.equal(nearDuplicateFindings(pairLock('#808080', '#8a8a8a')).length, 0, 'ten bytes apart is not');
  // Lock checks through the command: the direction is read from the lock.
  assert.deepEqual(runLockChecks(GOOD), [], 'the command runs the lock checks of the lock\'s direction and finds nothing in a good lock');
  assert.equal(runLockChecks(swapped).length, 1);
  assert.deepEqual(runLockChecks({ direction: 'painted' }), [], 'a lock of another direction, or none known, has no pixel lock checks');
  assert.deepEqual(runLockChecks(null), []);
}

// The checks do not throw on what they cannot read: an empty lock, an empty image, a size that does not fit the bytes.
{
  const weird = sheet(['f'], LEGEND, GOOD);
  for (const check of [orphans, doubles, protrusions, outlineThickness, outlineLight]) {
    assert.doesNotThrow(() => check.run({ ...weird, lock: {} }), `${check.id} reads an empty lock`);
    assert.doesNotThrow(() => check.run({ ...weird, lock: undefined }), `${check.id} reads no lock`);
    assert.doesNotThrow(() => check.run({ ...weird, pixels: new Uint8Array(2) }), `${check.id} reads bytes too short`);
    assert.doesNotThrow(() => check.run({ ...weird, cells: [] }), `${check.id} has no cell to read`);
  }
}

// The population: what the outline pass draws never fails a check that judges a line, in either mode and for all eight lights (D-25: the pass and the
// checks agree on what a one pixel line is). Shapes come from createRng, so the same run makes the same pictures.
{
  const names = Object.keys(GOOD.palette.tokens);
  const index = (token: string): number => names.indexOf(token) + 1;
  const ramps = Object.values<string[]>(GOOD.palette.ramps).map((ramp) => ramp.map(index));
  const fills = names.filter((name) => !name.startsWith('neutral.') && !name.startsWith('skin.0'));
  const lights = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
  const size = 24;
  let pictures = 0;
  for (const mode of ['single', 'selective'] as const) {
    for (const light of lights) {
      const lock = lockWith(mode, light);
      for (let seed = 0; seed < 40; seed++) {
        const rng = createRng(`pixel-checks:${mode}:${light}:${seed}`);
        const buffer = new IndexedBuffer(size, size);
        const shapes = rng.int(1, 7);
        for (let s = 0; s < shapes; s++) {
          const x0 = rng.int(3, 12);
          const y0 = rng.int(3, 12);
          const w = rng.int(3, 8);
          const h = rng.int(3, 8);
          const fill = index(rng.pick(fills));
          const round = rng.boolean(0.5);
          for (let y = y0; y < y0 + h; y++) {
            for (let x = x0; x < x0 + w; x++) {
              const corner = (x === x0 || x === x0 + w - 1) && (y === y0 || y === y0 + h - 1);
              if (!(round && corner)) buffer.set(x, y, fill);
            }
          }
        }
        outline(buffer, { mode, color: index('neutral.0'), ramps }, { direction: light } as LightSource);
        const pixels = new Uint8Array(size * size * 4);
        buffer.data.forEach((value, at) => {
          if (value === 0) return;
          const { r, g, b } = parseColor(GOOD.palette.tokens[names[value - 1]]);
          pixels.set([r, g, b, 255], at * 4);
        });
        const input: CheckInput = { sheet: 'props/pass', width: size, height: size, scale: 1, pixels, indices: null, palette: null, cells: [{ index: 0, frame: 0, x: 0, y: 0, width: size, height: size }], atlas: null, lock };
        for (const check of [orphans, doubles, protrusions, outlineThickness, outlineLight]) {
          const found = check.run(input);
          assert.deepEqual(found, [], `${check.id} finds nothing in what the outline pass draws (${mode}, light ${light}, seed ${seed}): ${found[0]?.hint}`);
        }
        pictures++;
      }
    }
  }
  assert.equal(pictures, 640, 'the population ran');
}

console.log('✨ exact pixel checks tests passed.\n');
