/**
 * The outline finishing pass, shading by normal and the light (PX-06, OL-01, OL-02, D-10, D-11): a single outline is a one pixel ring
 * on the four orthogonal sides with no corner pixel and no double; the pass is run over random silhouettes and its own output must
 * never hold a double (the property the later PX-06 check relies on, since it calls the same `isDoublePixel`); a selective outline
 * steps its ramp by the side of the light and holds at the ramp's ends; `shadeByNormal` lights the side that faces the light and takes
 * no distance to an edge; a vector light reduces to the nearest of eight directions.
 */

import assert from 'node:assert/strict';
import { createRng } from '@diorama/core/random';
import { CORNER_ARM, IndexedBuffer, createDrawing, isDoublePixel, lightStep, outline, paletteOf, shadeByNormal, type OutlineRule } from '@diorama/pixel';

console.log('🧪 Checking the outline pass, the light and shading by normal ...\n');

// Palette: 1 the fill, 2 to 5 a ramp of four steps (dark to light), 6 the outline's own color.
const palette = paletteOf({ palette: { tokens: { fill: '#808080', r0: '#101010', r1: '#404040', r2: '#909090', r3: '#f0f0f0', ink: '#000000' } } });
const FILL = 1;
const INK = 6;
const RAMP = [2, 3, 4, 5];
const single: OutlineRule = { mode: 'single', color: INK };
const selective: OutlineRule = { mode: 'selective', color: INK, ramps: [RAMP] };
const NW = { direction: 'nw' };

/** A buffer from rows of text: `.` clear, `#` the fill, `1` to `4` the ramp's steps, `o` the outline color. */
function fromRows(rows: string[]): IndexedBuffer {
  const buffer = new IndexedBuffer(rows[0].length, rows.length);
  rows.forEach((row, y) => [...row].forEach((ch, x) => buffer.set(x, y, ch === '.' ? 0 : ch === '#' ? FILL : ch === 'o' ? INK : RAMP[Number(ch) - 1])));
  return buffer;
}
function rowsOf(buffer: IndexedBuffer): string[] {
  const rows: string[] = [];
  for (let y = 0; y < buffer.height; y++) {
    rows.push([...buffer.data.subarray(y * buffer.width, (y + 1) * buffer.width)].map((i) => (i === 0 ? '.' : i === FILL ? '#' : i === INK ? 'o' : String(RAMP.indexOf(i) + 1))).join(''));
  }
  return rows;
}
const isInk = (index: number) => index === INK;
function doublesOf(buffer: IndexedBuffer, isLine: (index: number) => boolean = isInk): string[] {
  const found: string[] = [];
  for (let y = 0; y < buffer.height; y++) for (let x = 0; x < buffer.width; x++) if (isDoublePixel(buffer, x, y, isLine)) found.push(`(${x}, ${y})`);
  return found;
}
/** A buffer that marks (index 1) what the pass added: the pixels that were clear before and are not now. */
function addedBy(before: IndexedBuffer, after: IndexedBuffer): IndexedBuffer {
  const added = new IndexedBuffer(before.width, before.height);
  for (let i = 0; i < before.data.length; i++) added.data[i] = before.data[i] === 0 && after.data[i] !== 0 ? 1 : 0;
  return added;
}
const clone = (buffer: IndexedBuffer): IndexedBuffer => {
  const copy = new IndexedBuffer(buffer.width, buffer.height);
  copy.data.set(buffer.data);
  return copy;
};

// Test 2a: a filled square gets a one pixel ring on its four sides and no corner pixel; the pass works in place.
{
  const buffer = fromRows(['......', '.####.', '.####.', '.####.', '.####.', '......']);
  assert.equal(outline(buffer, single), buffer, 'the pass returns the buffer it changed');
  assert.deepEqual(rowsOf(buffer), ['.oooo.', 'o####o', 'o####o', 'o####o', 'o####o', '.oooo.'], 'a ring on the four sides, corners clear');
  assert.deepEqual(doublesOf(buffer), [], 'the ring has no double');
  const none = fromRows(['....', '.##.', '.##.', '....']);
  const held = rowsOf(none);
  outline(none, { mode: 'none' });
  assert.deepEqual(rowsOf(none), held, 'mode none changes nothing');
}

// Test 2b: an L-shaped blob gets no double at its inside corner: the pixel that would bend the line there is left out.
{
  const buffer = fromRows([
    '..........',
    '..##......',
    '..##......',
    '..######..',
    '..######..',
    '..........',
  ]);
  const before = clone(buffer);
  outline(buffer, single);
  assert.deepEqual(rowsOf(buffer), [
    '..oo......',
    '.o##o.....',
    '.o##.ooo..',
    '.o######o.',
    '.o######o.',
    '..oooooo..',
  ]);
  assert.deepEqual(doublesOf(buffer), [], 'no double anywhere on the result');
  assert.deepEqual(doublesOf(addedBy(before, buffer), (i) => i === 1), [], 'and none among the pixels the pass added');
}

// Test 2c: the one predicate. A real corner of a line drawn by hand (both arms straight for CORNER_ARM) is kept; a bend of short arms is a double.
{
  assert.equal(CORNER_ARM, 2);
  const frame = fromRows(['oooooo', 'o....o', 'o....o', 'o....o', 'oooooo']);
  assert.deepEqual(doublesOf(frame), [], 'the four corners of a hand-drawn rectangle are corners, not doubles');
  const stairs = fromRows(['o...', 'oo..', '.oo.', '..oo']);
  assert.deepEqual(doublesOf(stairs), ['(0, 1)', '(1, 1)', '(1, 2)', '(2, 2)', '(2, 3)'], 'in a staircase of one pixel steps, every pixel that bends is a double');
  const short = fromRows(['o..', 'o..', 'oo.']);
  assert.deepEqual(doublesOf(short), ['(0, 2)'], 'an L with one arm of a single pixel is a double');
  const junction = fromRows(['ooo', '.o.']);
  assert.deepEqual(doublesOf(junction), [], 'a junction has a pixel with three neighbours: not an elbow');
  assert.equal(doublesOf(fromRows(['oo', 'oo'])).length, 4, 'a 2 by 2 block is a line thickened at every pixel: each one bends');
  assert.equal(isDoublePixel(short, 0, 0, isInk), false, 'the end of a line is not a double');
  assert.equal(isDoublePixel(short, -3, 9, isInk), false, 'a pixel outside the buffer is not a double');
  assert.equal(isDoublePixel(short, 2, 0, isInk), false, 'a pixel that is not the line is not a double');
}

// Test 3: a property over 200 silhouettes: the outline's own output has no double, it only adds to clear pixels beside the shape,
// it is the same on every run, and it really removes bends (the plain dilation of some of these has them).
{
  const make = (seed: number): IndexedBuffer => {
    const rng = createRng(seed);
    const buffer = new IndexedBuffer(24, 24);
    const d = createDrawing(buffer, palette);
    for (let n = rng.int(1, 3); n > 0; n--) {
      const w = rng.int(1, 12);
      const h = rng.int(1, 12);
      const x = rng.int(1, 22 - w + 1);
      const y = rng.int(1, 22 - h + 1);
      if (rng.boolean()) d.ellipse(x, y, w, h, 'fill', true);
      else d.rect(x, y, w, h, 'fill');
    }
    return buffer;
  };
  let dilation = 0;
  let drawn = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const before = make(seed);
    const after = clone(before);
    outline(after, single);
    assert.deepEqual(doublesOf(after), [], `silhouette ${seed}: the output has no double`);
    for (let i = 0; i < before.data.length; i++) {
      if (before.data[i] !== 0) assert.equal(after.data[i], before.data[i], `silhouette ${seed}: the shape itself is untouched`);
    }
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        if (after.get(x, y) !== INK) continue;
        assert.equal(before.get(x, y), 0, `silhouette ${seed}: the line goes on clear pixels`);
        assert.ok(before.get(x - 1, y) || before.get(x + 1, y) || before.get(x, y - 1) || before.get(x, y + 1), `silhouette ${seed}: and beside the shape, never past a diagonal`);
        drawn++;
      }
    }
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        if (before.get(x, y) === 0 && (before.get(x - 1, y) || before.get(x + 1, y) || before.get(x, y - 1) || before.get(x, y + 1))) dilation++;
      }
    }
    const again = make(seed);
    outline(again, single);
    assert.deepEqual([...again.data], [...after.data], `silhouette ${seed}: the same source gives the same pixels`);
  }
  assert.ok(drawn > 0 && drawn < dilation, `the pass took bends out of some of the 200 outlines (${drawn} line pixels of ${dilation} in the plain dilation)`);
}

// Test 4: a selective outline: a step lighter on the sides that face the light (north and west for `nw`), a step darker on the others.
{
  const buffer = fromRows(['........', '........', '..2222..', '..2222..', '..2222..', '..2222..', '........', '........']);
  outline(buffer, selective, NW);
  assert.deepEqual(rowsOf(buffer), ['........', '..3333..', '.322221.', '.322221.', '.322221.', '.322221.', '..1111..', '........'], 'north and west one step up the ramp, south and east one step down');
  assert.deepEqual(doublesOf(addedBy(fromRows(['........', '........', '..2222..', '..2222..', '..2222..', '..2222..', '........', '........']), buffer), (i) => i === 1), []);

  const top = fromRows(['......', '.4444.', '.4444.', '......']);
  outline(top, selective, NW);
  assert.equal(top.get(1, 0), INK, 'the lit side of the top step has nowhere lighter to go: the line takes the rule color, not the fill\'s own');
  assert.equal(top.get(1, 3), RAMP[2], 'the shaded side of the top step is one down');
  const bottom = fromRows(['......', '.1111.', '.1111.', '......']);
  outline(bottom, selective, NW);
  assert.equal(bottom.get(1, 0), RAMP[1], 'the lit side of the bottom step is one up');
  assert.equal(bottom.get(1, 3), INK, 'and the shaded side of the bottom step the same');
  const bare = fromRows(['......', '.4444.', '.4444.', '......']);
  outline(bare, { mode: 'selective', ramps: [RAMP] }, NW);
  assert.equal(bare.get(1, 0), RAMP[3], 'with no color in the rule the end of the ramp is kept');

  const south = fromRows(['......', '.2222.', '.2222.', '......']);
  outline(south, selective, { direction: 'se' });
  assert.deepEqual([south.get(1, 0), south.get(1, 3)], [RAMP[0], RAMP[2]], 'with the light from the south east the sides swap');
  const aside = fromRows(['......', '.2222.', '.2222.', '......']);
  outline(aside, selective, { direction: 'n' });
  assert.deepEqual([aside.get(1, 0), aside.get(0, 1), aside.get(5, 1), aside.get(1, 3)], [RAMP[2], RAMP[0], RAMP[0], RAMP[0]], 'a side turned across the light is darker, only the side facing it is lighter');

  const unramped = fromRows(['......', '.####.', '.####.', '......']);
  outline(unramped, selective, NW);
  assert.deepEqual([unramped.get(1, 0), unramped.get(1, 3), unramped.get(0, 1)], [INK, INK, INK], 'a fill that is in no ramp gets the rule color');
  assert.throws(() => outline(fromRows(['....', '.##.', '....']), { mode: 'selective', ramps: [RAMP] }, NW), /in no ramp of the style lock.*outline\.token/, 'with no color for it, a clear Error');
  assert.throws(() => outline(fromRows(['....', '.22.', '....']), selective), /needs a direction|has no light/, 'selective reads the light: without one it is an Error');
  assert.throws(() => outline(fromRows(['..']), { mode: 'single' }), /names its color/);
  assert.throws(() => outline(fromRows(['..']), { mode: 'glow' as never }), /none, single or selective/);
}

// Test 4a: a selective outline is never the color of the fill it touches, whatever step the fill is (random fills from the ramp).
{
  const names = ['r0', 'r1', 'r2', 'r3'] as const;
  for (let seed = 1; seed <= 100; seed++) {
    const rng = createRng(1000 + seed);
    const before = new IndexedBuffer(20, 20);
    const d = createDrawing(before, palette);
    for (let n = rng.int(1, 3); n > 0; n--) d.ellipse(rng.int(2, 8), rng.int(2, 8), rng.int(2, 10), rng.int(2, 10), rng.pick(names), true);
    const after = clone(before);
    outline(after, selective, { direction: rng.pick(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) });
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        if (before.get(x, y) !== 0 || after.get(x, y) === 0) continue;
        const touching = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => before.get(x + dx, y + dy)).filter((i) => i !== 0);
        assert.ok(touching.length > 0 && after.get(x, y) !== touching[0], `silhouette ${seed}: the line at (${x}, ${y}) is not the color of the fill it touches`);
      }
    }
    assert.deepEqual(doublesOf(addedBy(before, after), (i) => i === 1), [], `silhouette ${seed}: and has no double`);
  }
}

// Test 4b: the light: eight directions, and a vector reduced to the nearest by integer comparison.
{
  const expected: Record<string, [number, number]> = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };
  for (const [name, step] of Object.entries(expected)) assert.deepEqual([...lightStep({ direction: name })], step, `${name} is the step toward the light`);
  assert.deepEqual([...lightStep({ vector: [-1, -1, 1] })], [-1, -1]);
  assert.deepEqual([...lightStep({ vector: [-3, 0.5, 1] })], [-1, 0], 'a small y is dropped');
  assert.deepEqual([...lightStep({ vector: [0.2, 4, 2] })], [0, 1]);
  assert.deepEqual([...lightStep({ vector: [5, 2, 0] })], [1, 0], 'on the boundary a tie goes to the axis');
  assert.deepEqual([...lightStep({ vector: [5, 3, 0] })], [1, 1], 'past it, a diagonal');
  assert.deepEqual([...lightStep({ vector: [1, -1, 0] })], [1, -1]);
  assert.throws(() => lightStep({ vector: [0, 0, 1] }), /straight at the viewer/);
  assert.throws(() => lightStep({ direction: 'up' }), /not one of n, ne/);
  assert.throws(() => lightStep({}), /needs a direction/);
  assert.throws(() => lightStep(undefined), /no light/);
}

// Test 5: shading by normal: the side that faces the light is the lightest, the side that faces away the darkest, and nothing depends on the distance to an edge.
{
  const disc = (light: { direction: string }) => {
    const buffer = new IndexedBuffer(12, 12);
    createDrawing(buffer, palette).ellipse(0, 0, 12, 12, 'fill', true);
    shadeByNormal(buffer, { x: 0, y: 0, w: 12, h: 12 }, (x, y) => {
      const nx = (x + 0.5 - 6) / 6;
      const ny = (y + 0.5 - 6) / 6;
      return { x: nx, y: ny, z: Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) };
    }, RAMP, light);
    return buffer;
  };
  const lit = disc(NW);
  const steps = new Set<number>();
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) if (lit.get(x, y)) steps.add(lit.get(x, y));
  assert.deepEqual([...steps].sort(), RAMP, 'every step of the ramp is used on a disc');
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      if (lit.get(x, y) === RAMP[3]) assert.ok(x + y < 11, `the lightest step is on the side facing the light, not at (${x}, ${y})`);
      if (lit.get(x, y) === RAMP[0]) assert.ok(x + y >= 11, `the darkest step is on the far side, not at (${x}, ${y})`);
    }
  }
  assert.ok(RAMP.indexOf(lit.get(3, 3)) > RAMP.indexOf(lit.get(8, 8)), 'upper left is lighter than lower right for nw');
  const flipped = disc({ direction: 'se' });
  assert.ok(RAMP.indexOf(flipped.get(8, 8)) > RAMP.indexOf(flipped.get(3, 3)), 'and the other way round for se');
  assert.equal(lit.get(0, 0), 0, 'the clear pixels around the disc stay clear');

  // No distance to an edge: a flat surface facing the viewer is one step all over, however far from the rim a pixel is.
  const flat = new IndexedBuffer(8, 8);
  createDrawing(flat, palette).rect(0, 0, 8, 8, 'fill');
  shadeByNormal(flat, { x: 0, y: 0, w: 8, h: 8 }, () => ({ x: 0, y: 0, z: 1 }), RAMP, NW);
  assert.equal(new Set(flat.data).size, 1, 'a flat normal gives one step across the whole face');
  assert.equal(shadeByNormal.length, 5, 'its parameters are the buffer, the region, the normal, the ramp and the light: no distance');

  // A face turned toward the light takes the lightest step, one turned away the darkest, whatever its size.
  const faces = new IndexedBuffer(4, 2);
  createDrawing(faces, palette).rect(0, 0, 4, 2, 'fill');
  shadeByNormal(faces, { x: 0, y: 0, w: 2, h: 2 }, () => ({ x: -1, y: -1, z: 1 }), RAMP, NW);
  shadeByNormal(faces, { x: 2, y: 0, w: 2, h: 2 }, () => ({ x: 1, y: 1, z: -0.2 }), RAMP, NW);
  assert.deepEqual([faces.get(0, 0), faces.get(3, 1)], [RAMP[3], RAMP[0]]);

  // The edges: a region partly outside the buffer is clipped, a float or a bad normal is an Error that says where.
  const clipped = new IndexedBuffer(4, 4);
  createDrawing(clipped, palette).rect(0, 0, 4, 4, 'fill');
  shadeByNormal(clipped, { x: -2, y: -2, w: 4, h: 4 }, () => ({ x: 0, y: 0, z: 1 }), RAMP, NW);
  assert.equal(clipped.get(1, 1) === FILL, false, 'the part inside is shaded');
  assert.equal(clipped.get(2, 2), FILL, 'and the part outside the region is not');
  assert.throws(() => shadeByNormal(clipped, { x: 0.5, y: 0, w: 2, h: 2 }, () => ({ x: 0, y: 0, z: 1 }), RAMP, NW), /region\.x must be a whole number/);
  assert.throws(() => shadeByNormal(clipped, { x: 0, y: 0, w: 2, h: 2 }, () => ({ x: 0, y: 0, z: 0 }), RAMP, NW), /normal at \(0, 0\).*length above 0/);
  assert.throws(() => shadeByNormal(clipped, { x: 0, y: 0, w: 2, h: 2 }, () => ({ x: NaN, y: 0, z: 1 }), RAMP, NW), /finite numbers/);
  assert.throws(() => shadeByNormal(clipped, { x: 0, y: 0, w: 2, h: 2 }, () => ({ x: 0, y: 0, z: 1 }), [], NW), /ramp is a list of palette indices/);
}

console.log('✨ pixel outline tests passed.\n');
