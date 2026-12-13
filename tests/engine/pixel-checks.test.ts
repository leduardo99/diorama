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
  definePixelAsset, doubles, IndexedBuffer, jitter, loopClosure, nearDuplicateFindings, nearDuplicates, nearPairs, orphans, outline, outlineLight, outlineThickness, protrusions,
  rampOrder, rampOrderFindings, THRESHOLDS, badRampSteps, transitionEnds, type LightSource,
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

// The motion checks (AN-01, AN-02, AN-03) read a strip of cells and the atlas that names its clips; `strip` makes one from frames written as rows of letters.
{
  /** A sheet of one row: each frame is rows of letters (`.` clear), laid side by side, with the atlas `animations` and `data` given. */
  function strip(frames: string[][], animations: Record<string, number[]>, data: Record<string, unknown>, lockOf: Lock = lockWith('none')): CheckInput {
    const w = frames[0][0].length;
    const h = frames[0].length;
    const width = w * frames.length;
    const pixels = new Uint8Array(width * h * 4);
    frames.forEach((rows, f) => rows.forEach((row, y) => [...row].forEach((letter, x) => {
      if (letter === '.') return;
      const { r, g, b } = parseColor(lockOf.palette.tokens[LEGEND[letter as keyof typeof LEGEND]]);
      pixels.set([r, g, b, 255], (y * width + f * w + x) * 4);
    })));
    const cells = frames.map((_, f) => ({ index: f, frame: f, x: f * w, y: 0, width: w, height: h }));
    return { sheet: 'props/motion', width, height: h, scale: 1, pixels, indices: null, palette: null, cells, atlas: { meta: { animations, data } }, lock: lockOf };
  }
  const grow = (n: number): string[] => ['.........', ...Array.from({ length: 3 }, () => 'f'.repeat(n) + '.'.repeat(9 - n)), '.........'];
  const key = (found: ReturnType<typeof loopClosure.run>) => found.map((f) => [f.rule, f.cell, f.frame, f.x, f.y, f.measured, f.threshold]);

  // AN-01: a loop that closes by a step as big as its biggest passes; one that closes harder fails, with the two step sizes in the hint. Only a clip that says it loops is judged.
  {
    const data = { clips: { go: { frames: 4, loop: true } } };
    const calm = strip([grow(2), grow(3), grow(4), grow(3)], { go: [0, 1, 2, 3] }, data);
    assert.deepEqual(loopClosure.run(calm), [], 'the last frame is next to the first as the others are next to each other');
    const jump = strip([grow(2), grow(3), grow(4), grow(5)], { go: [0, 1, 2, 3] }, data);
    const found = loopClosure.run(jump);
    assert.deepEqual(key(found), [['AN-01', 3, 3, 2, 1, 6, THRESHOLDS['AN-01']]], 'one finding on the last frame, at the first pixel where it differs from the first; 9 differing pixels against a biggest step of 3');
    assert.match(found[0].hint, /step of 9 pixels/, 'the hint says the closing step');
    assert.match(found[0].hint, /biggest step inside it is 3 \(frame 0 to 1\)/, 'and the biggest step, with its frames');
    const once = strip([grow(2), grow(3), grow(4), grow(5)], { go: [0, 1, 2, 3] }, { clips: { go: { frames: 4 } } });
    assert.deepEqual(loopClosure.run(once), [], 'a clip that plays once has no closing step');
    const equal = strip([grow(2), grow(3), grow(4), grow(5), grow(2), grow(3)], { go: [0, 1, 2, 3, 0, 1] }, data);
    assert.deepEqual(loopClosure.run(equal), [], 'a step equal to the biggest passes (CHK-01)');
    // The closing step is 3 columns of 3 pixels against a biggest step of 3: grow(5) back to grow(2) is 9, so a clip whose biggest step is 9 passes.
    const wide = strip([grow(2), grow(5), grow(2), grow(5)], { go: [0, 1, 2, 3] }, data);
    assert.deepEqual(loopClosure.run(wide), [], 'a loop whose every step is as large as its closing one passes');
    const held = strip([grow(2), grow(3), grow(4), grow(3)], { go: [0, 0, 1, 2, 3, 3] }, data);
    assert.deepEqual(loopClosure.run(held), [], 'holds repeat a cell and are one frame');
    assert.deepEqual(loopClosure.run({ ...jump, atlas: null }), [], 'a sheet with no atlas has no clip');
    assert.deepEqual(loopClosure.run({ ...jump, atlas: { meta: { animations: { go: [0, 1, 2, 3] } } } }), [], 'an atlas that does not say the clip loops is not judged');
    assert.deepEqual(loopClosure.run({ ...jump, atlas: { meta: { animations: { go: [0, 9] }, data } } }), [], 'a clip that names a cell the sheet does not have is left alone');
  }

  // Holds: written to the atlas as repeated indices; the declaration is checked and the strip is states then clips.
  {
    const lock = lockWith('none');
    const asset = definePixelAsset({
      lock, width: 4, height: 4, pivot: { x: 0, y: 3 },
      clips: { flicker: { frames: 4, loop: true, holds: [2, 1, 1, 2] } },
      render: ({ clip, rect }) => rect(0, 0, 1 + clip!.frame, 1, 'amber.1'),
    });
    assert.deepEqual(asset.animations, { flicker: [0, 0, 1, 2, 3, 3] }, 'a clip of 4 frames with holds 2, 1, 1, 2 plays cells 0 0 1 2 3 3');
    assert.equal(asset.fps, undefined, 'a clip with no fps leaves the asset at its default');
    assert.equal(definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 0 }, clips: { c: { frames: 2, fps: 9 } }, render: () => {} }).fps, 9, 'an asset with one clip takes the clip\'s fps for the sheet');
    assert.equal(definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 0 }, fps: 4, clips: { c: { frames: 2, fps: 9 } }, render: () => {} }).fps, 4, 'an fps of the asset wins');
    assert.equal(definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 0 }, clips: { c: { frames: 2, fps: 9 }, d: { frames: 2, fps: 3 } }, render: () => {} }).fps, undefined, 'with several clips there is no one speed to take');
    assert.equal(asset.frames, 4, 'the strip has one cell for each drawn frame, not for each tick');
    assert.deepEqual(asset.data, { clips: { flicker: { frames: 4, loop: true } } }, 'the atlas data says what a game reads of the clip');
    const withStates = definePixelAsset({
      lock, width: 4, height: 4, pivot: { x: 0, y: 3 }, fps: 6,
      states: { shut: ({ rect }) => rect(0, 0, 4, 1, 'amber.1'), ajar: ({ rect }) => rect(0, 0, 4, 2, 'amber.1') },
      clips: { opening: { frames: 3, from: 'shut', to: 'ajar', fps: 12, events: [{ frame: 1, name: 'creak' }], offsets: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 0 }] } },
      render: ({ clip, rect }) => rect(0, 0, 4, 1 + (clip!.frame === 1 ? 1 : 0), 'amber.1'),
    });
    assert.deepEqual(withStates.animations, { shut: [0], ajar: [1], opening: [2, 3, 4] }, 'the states come first in the strip, one cell each, and then the frames of each clip');
    assert.deepEqual(withStates.data, { states: ['shut', 'ajar'], clips: { opening: { frames: 3, fps: 12, loop: false, from: 'shut', to: 'ajar', events: [{ frame: 1, name: 'creak' }] } }, offsets: { opening: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 0 }] } }, 'the states, the clips in the shape scenery pieces use, and the offsets by clip name');
    const column = (buffer: IndexedBuffer) => Array.from({ length: 4 }, (_, y) => buffer.data[y * 4]);
    assert.deepEqual(column(withStates.renderCell(3, 0)).map((v) => v !== 0), [false, true, true, false], 'a frame with a declared offset is drawn shifted by it (the frame 1 of the clip: 2 rows, moved down by 1)');
    assert.throws(() => definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 0 }, clips: { c: { frames: 2, offsets: [{ x: 5, y: 0 }, { x: 0, y: 0 }] } }, render: ({ rect }) => rect(0, 0, 4, 4, 'amber.1') }).renderCell(0, 0), /moves a drawn pixel out of the cell/, 'an offset that cuts the drawing is an Error');
    const bad = (clips: Record<string, any>, states?: Record<string, any>, extra: Record<string, unknown> = {}) => () => definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 0 }, clips, ...(states ? { states } : {}), ...extra, render: () => {} });
    assert.throws(bad({ c: { frames: 2, holds: [1] } }), /holds has one whole number for each of the 2 frames/);
    assert.throws(bad({ c: { frames: 2, holds: [1, 0] } }), /holds\[1\] must be a whole number of 1 or more/);
    assert.throws(bad({ c: { frames: 2, offsets: [{ x: 0.5, y: 0 }, { x: 0, y: 0 }] } }), /offsets\[0\]\.x must be a whole number/);
    assert.throws(bad({ c: { frames: 2, from: 'a', to: 'b' } }, { a: () => {} }), /to is "b"/);
    assert.throws(bad({ c: { frames: 2, from: 'a' } }, { a: () => {} }), /both from and to/);
    assert.throws(bad({ c: { frames: 2, events: [{ frame: 2, name: 'x' }] } }), /event "x" is on frame 2/);
    assert.throws(bad({ a: { frames: 1 } }, { a: () => {} }), /has the name of a still state/);
    assert.throws(bad({ c: { frames: 2 } }, undefined, { frames: 3 }), /frames is left out/);
    assert.throws(bad({ c: { frames: 2 } }, undefined, { data: { clips: {} } }), /data\.clips is written from the states and clips/);
    assert.throws(bad({ c: { frames: 2 } }, undefined, { animations: { c: [0] } }), /animations and the states or clips both name "c"/);
    assert.deepEqual(definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 0 }, frames: 3, animations: { run: [0, 1, 2] }, data: { kind: 'x' }, render: () => {} }).animations, { run: [0, 1, 2] }, 'an asset with no states or clips is what it was: its animations and data are its own');
  }

  // AN-02: a transition starts on its `from` still and ends on its `to` still, pixel for pixel; one differing pixel is found, at that pixel.
  {
    const SHUT = ['....', '.ff.', '.ff.', '....'];
    const OPEN = ['....', '.ff.', '.dd.', '....'];
    const MID = ['....', '.ff.', '.fd.', '....'];
    const data = { states: ['shut', 'open'], clips: { opening: { frames: 3, from: 'shut', to: 'open' } } };
    const animations = { shut: [0], open: [1], opening: [2, 3, 4] };
    assert.deepEqual(transitionEnds.run(strip([SHUT, OPEN, SHUT, MID, OPEN], animations, data)), [], 'a transition whose ends are its stills passes');
    const off = ['....', '.ff.', '.dd.', '..d.'];
    const found = transitionEnds.run(strip([SHUT, OPEN, SHUT, MID, off], animations, data));
    assert.deepEqual(key(found), [['AN-02', 4, 4, 2, 3, 1, THRESHOLDS['AN-02']]], 'the last frame differs from the open still by one pixel: found on that frame, at that pixel');
    assert.match(found[0].hint, /last frame \(2\) of the transition "opening" differs from the still "open" in 1 pixel, the first at 2,3/);
    const both = transitionEnds.run(strip([SHUT, OPEN, OPEN, MID, SHUT], animations, data));
    assert.deepEqual(key(both).map((row) => row.slice(0, 3)), [['AN-02', 2, 2], ['AN-02', 4, 4]], 'each end that differs is a finding of its own');
    const lost = transitionEnds.run(strip([SHUT, SHUT, MID, OPEN], { shut: [0], opening: [1, 2, 3] }, { states: ['shut'], clips: { opening: { frames: 3, from: 'shut', to: 'open' } } }));
    assert.deepEqual(lost.map((f) => [f.cell, f.measured]), [[3, 'no still "open"']], 'a state the sheet has no still for is a finding on the last frame');
    assert.deepEqual(transitionEnds.run(strip([SHUT, OPEN, SHUT, MID, OPEN], animations, { states: data.states, clips: { opening: { frames: 3 } } })), [], 'a clip with no from and to is not a transition');
    assert.deepEqual(transitionEnds.run({ ...strip([SHUT], {}, {}), atlas: null }), [], 'a sheet with no atlas has none');
  }

  // AN-03: a shift of the drawn part that the offsets do not declare is a finding; the same shift declared passes; the size of the shift is the measure; a frame that changes the box is not a shift.
  {
    const A = ['......', '.ff...', '.ff...', '......'];
    const B = ['......', '..ff..', '..ff..', '......'];
    const C = ['......', '....ff', '....ff', '......'];
    const clip = (extra: Record<string, unknown> = {}) => ({ clips: { move: { frames: 2, ...extra } } });
    const found = jitter.run(strip([A, B], { move: [0, 1] }, clip()));
    assert.deepEqual(key(found), [['AN-03', 1, 1, 2, 1, 1, THRESHOLDS['AN-03']]], 'a 1 px shift with no offset declared fails at its frame, at the corner of the drawn part');
    assert.match(found[0].hint, /frame 1 sits 1 pixel right from where frame 0 put the drawing/);
    assert.deepEqual(jitter.run(strip([A, B], { move: [0, 1] }, { ...clip(), offsets: { move: [{ x: 0, y: 0 }, { x: 1, y: 0 }] } })), [], 'the same shift with a declared 1 px offset passes');
    assert.equal(jitter.run(strip([A, B], { move: [0, 1] }, { ...clip(), offsets: { move: [{ x: 1, y: 0 }, { x: 2, y: 0 }] } })).length, 0, 'an offset counts as the difference between two frames, not as a place');
    assert.equal(jitter.run(strip([A, B], { move: [0, 1] }, { ...clip(), offsets: { move: [{ x: 0, y: 0 }, { x: 0, y: 1 }] } })).length, 1, 'a declared move the other way does not explain it');
    const far = jitter.run(strip([A, C], { move: [0, 1] }, clip()));
    assert.deepEqual(far.map((f) => f.measured), [3], 'a 3 px shift that nothing declares is reported with its size');
    assert.match(far[0].hint, /sits 3 pixels right/);
    const partly = jitter.run(strip([A, C], { move: [0, 1] }, { ...clip(), offsets: { move: [{ x: 0, y: 0 }, { x: 1, y: 0 }] } }));
    assert.deepEqual(partly.map((f) => f.measured), [2], 'a shift declared in part is reported by what is left');
    const grown = ['......', '.fff..', '.fff..', '......'];
    assert.deepEqual(jitter.run(strip([A, grown], { move: [0, 1] }, clip())), [], 'a frame that changes the size of the drawn part is not a shift');
    assert.deepEqual(jitter.run(strip([A, A], { move: [0, 1] }, clip())), [], 'a clip that stays in place has no shift');
    assert.deepEqual(jitter.run(strip([A, A, B], { move: [0, 0, 1, 2] }, { clips: { move: { frames: 3 } } })).map((f) => f.cell), [2], 'a held frame is one frame, and the shift is found on the frame reached');
    const loops = jitter.run(strip([A, B], { move: [0, 1] }, { clips: { move: { frames: 2, loop: true } } }));
    assert.deepEqual(loops.map((f) => f.cell), [1, 0], 'a loop is judged from its last frame to its first as well: the shift back is a finding on the first frame');
    assert.deepEqual(jitter.run(strip([A, B], { move: [0, 1] }, { clips: { move: { frames: 2, loop: true } }, offsets: { move: [{ x: 0, y: 0 }, { x: 1, y: 0 }] } })), [], 'the offsets of a loop that end where they began explain both shifts');
    assert.deepEqual(jitter.run({ ...strip([A, B], {}, {}), atlas: null }), [], 'a sheet with no atlas has none');
    assert.equal(jitter.run(strip([A, B, A, A], { move: [0, 1] }, clip())).length, 1, 'only the clip is read: the cells outside it are left alone');
  }

  // The motion checks do not throw on what they cannot read.
  {
    const odd = strip([grow(2), grow(3)], { go: [0, 1] }, { clips: { go: { frames: 2, loop: true } } });
    for (const check of [loopClosure, transitionEnds, jitter]) {
      assert.doesNotThrow(() => check.run({ ...odd, lock: undefined }), `${check.id} reads no lock`);
      assert.doesNotThrow(() => check.run({ ...odd, pixels: new Uint8Array(2) }), `${check.id} reads bytes too short`);
      assert.doesNotThrow(() => check.run({ ...odd, cells: [] }), `${check.id} has no cell to read`);
      assert.doesNotThrow(() => check.run({ ...odd, atlas: { meta: { animations: 'x', data: { clips: [] } } } }), `${check.id} reads an atlas of the wrong shape`);
      assert.deepEqual(check.run({ ...odd, atlas: undefined }), [], `${check.id} has nothing to say of a sheet with no atlas`);
    }
  }
}

console.log('✨ exact pixel checks tests passed.\n');
