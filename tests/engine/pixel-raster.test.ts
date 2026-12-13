/**
 * Vector silhouettes by scanline (PIX-02, D-09 path 3): `fillContours` fills a pixel if and only if its centre is inside the outlines
 * under the rule, on half-open spans. Held here: the area of a square, two shapes that share an edge (no overlap, no seam), a ring
 * under both rules, a contour too small to enclose anything, the bad inputs, a shape from `@diorama/draw` turned into pixels by the
 * caller, and that the same outline fills the same pixels twice.
 */

import assert from 'node:assert/strict';
import { Polygon } from '@diorama/draw';
import { IndexedBuffer, MAX_CONTOUR_POINTS, createDrawing, fillContours, paletteOf, type Contour } from '@diorama/pixel';

console.log('🧪 Checking the vector silhouettes by scanline ...\n');

const palette = paletteOf({ palette: { tokens: { a: '#ffffff', b: '#ff0000' } } });
const lit = (buffer: IndexedBuffer) => buffer.data.reduce((count, index) => count + (index === 0 ? 0 : 1), 0);
const square = (x0: number, y0: number, x1: number, y1: number, clockwise = true): Contour => {
  const corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return clockwise ? corners : [...corners].reverse();
};
const picture = (buffer: IndexedBuffer): string[] => {
  const rows: string[] = [];
  for (let y = 0; y < buffer.height; y++) rows.push([...buffer.data.subarray(y * buffer.width, (y + 1) * buffer.width)].map((i) => '.#o'[i]).join(''));
  return rows;
};

// Test 1a: a square from (0, 0) to (4, 4) fills exactly 16 pixels.
{
  const buffer = new IndexedBuffer(8, 8);
  fillContours(buffer, [square(0, 0, 4, 4)], 'nonzero', 1);
  assert.equal(lit(buffer), 16, 'a 4 by 4 square is 16 pixels');
  assert.deepEqual(picture(buffer).slice(0, 5), ['####....', '####....', '####....', '####....', '........'], 'columns 0 to 3 and rows 0 to 3');
  const evenodd = new IndexedBuffer(8, 8);
  fillContours(evenodd, [square(0, 0, 4, 4)], 'evenodd', 1);
  assert.deepEqual([...evenodd.data], [...buffer.data], 'one square is the same under both rules');
  const counter = new IndexedBuffer(8, 8);
  fillContours(counter, [square(0, 0, 4, 4, false)], 'nonzero', 1);
  assert.deepEqual([...counter.data], [...buffer.data], 'and whichever way it winds');
}

// Test 1b: two squares that share the edge x = 4 neither overlap nor leave a seam, drawn with the two indices.
{
  const buffer = new IndexedBuffer(8, 4);
  fillContours(buffer, [square(0, 0, 4, 4)], 'nonzero', 1);
  fillContours(buffer, [square(4, 0, 8, 4)], 'nonzero', 2);
  assert.equal(lit(buffer), 32, 'two 4 by 4 squares side by side are 32 pixels');
  for (let y = 0; y < 4; y++) assert.deepEqual([...buffer.data.subarray(y * 8, y * 8 + 8)], [1, 1, 1, 1, 2, 2, 2, 2], 'the first ends at column 3 and the second starts at column 4');
  // Stacked: the same on y.
  const stacked = new IndexedBuffer(4, 8);
  fillContours(stacked, [square(0, 0, 4, 4)], 'nonzero', 1);
  fillContours(stacked, [square(0, 4, 4, 8)], 'nonzero', 2);
  assert.equal(stacked.data.filter((i) => i === 1).length, 16);
  assert.equal(stacked.data.filter((i) => i === 2).length, 16, 'stacked squares share row 4 without overlap or seam');
  // Both in one call: the shared edge does not matter either.
  const together = new IndexedBuffer(8, 4);
  fillContours(together, [square(0, 0, 4, 4), square(4, 0, 8, 4)], 'nonzero', 1);
  assert.equal(lit(together), 32, 'two touching contours in one call fill both');
}

// Test 1c: a ring, an outer square and an inner one wound the opposite way, keeps its hole under both rules.
{
  const nonzero = new IndexedBuffer(8, 8);
  fillContours(nonzero, [square(0, 0, 8, 8), square(2, 2, 6, 6, false)], 'nonzero', 1);
  assert.equal(lit(nonzero), 64 - 16, 'the hole is 4 by 4');
  assert.equal(nonzero.get(3, 3), 0);
  const evenodd = new IndexedBuffer(8, 8);
  fillContours(evenodd, [square(0, 0, 8, 8), square(2, 2, 6, 6, false)], 'evenodd', 1);
  assert.deepEqual([...evenodd.data], [...nonzero.data], 'under evenodd the winding does not matter: the same ring');
}

// Test 1d: two inner squares of the same winding fill the hole under nonzero and leave it under evenodd.
{
  const nonzero = new IndexedBuffer(8, 8);
  fillContours(nonzero, [square(0, 0, 8, 8), square(2, 2, 6, 6)], 'nonzero', 1);
  assert.equal(lit(nonzero), 64, 'the inner square of the same winding is filled twice over, so it is in');
  const evenodd = new IndexedBuffer(8, 8);
  fillContours(evenodd, [square(0, 0, 8, 8), square(2, 2, 6, 6)], 'evenodd', 1);
  assert.equal(lit(evenodd), 64 - 16, 'under evenodd it is a hole whatever its winding');
}

// Test 1e: a contour with fewer than 3 points draws nothing; an empty list and a missing buffer area are not errors.
{
  const buffer = new IndexedBuffer(4, 4);
  fillContours(buffer, [[{ x: 0, y: 0 }, { x: 4, y: 4 }], [{ x: 1, y: 1 }], []], 'nonzero', 1);
  assert.equal(lit(buffer), 0, 'two points enclose nothing');
  fillContours(buffer, [], 'evenodd', 1);
  assert.equal(lit(buffer), 0, 'no contours, no pixels');
  fillContours(buffer, [[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }]], 'nonzero', 1);
  assert.equal(lit(buffer), 0, 'three points on a line enclose nothing');
}

// Test 1f: the centre of a pixel decides, so an outline that only touches a pixel's corner leaves it out, and clipping is silent.
{
  const buffer = new IndexedBuffer(4, 4);
  // A triangle half over the top left pixel: (0, 0), (1, 0), (0, 1) has the centre (0.5, 0.5) exactly on its slanted edge: x + y = 1.
  fillContours(buffer, [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]], 'nonzero', 1);
  assert.equal(lit(buffer), 0, 'a centre exactly on the right edge is out (half open)');
  fillContours(buffer, [square(-100, -100, 100, 100)], 'nonzero', 1);
  assert.equal(lit(buffer), 16, 'a shape far larger than the buffer fills it and nothing throws');
  const outside = new IndexedBuffer(4, 4);
  fillContours(outside, [square(10, 10, 20, 20)], 'nonzero', 1);
  assert.equal(lit(outside), 0, 'a shape entirely outside draws nothing');
  const half = new IndexedBuffer(4, 4);
  fillContours(half, [square(0.5, 0.5, 2.5, 2.5)], 'nonzero', 1);
  assert.deepEqual(picture(half).slice(0, 3), ['##..', '##..', '....'], 'a square from 0.5 to 2.5: the centres 0.5 and 1.5 are in (the left edge is in), 2.5 is on the right edge and out');
}

// Test 1g: bad input is an Error with a hint (T-02-25): non-finite coordinates, a bad rule, a bad index, too many points.
{
  const buffer = new IndexedBuffer(4, 4);
  assert.throws(() => fillContours(buffer, [[{ x: 0, y: 0 }, { x: NaN, y: 0 }, { x: 0, y: 4 }]], 'nonzero', 1), /point 1 of contour 0 is \(NaN, 0\): a point is a pair of finite numbers/);
  assert.throws(() => fillContours(buffer, [[{ x: 0, y: 0 }, { x: Infinity, y: 0 }, { x: 0, y: 4 }]], 'nonzero', 1), /finite numbers/);
  assert.throws(() => fillContours(buffer, [square(0, 0, 2, 2)], 'winding' as never, 1), /'nonzero' or 'evenodd'/);
  assert.throws(() => fillContours(buffer, [square(0, 0, 2, 2)], 'nonzero', 0), /palette index is a whole number from 1 to 255/);
  assert.throws(() => fillContours(buffer, 'x' as never, 'nonzero', 1), /list of lists/);
  const huge = [Array.from({ length: MAX_CONTOUR_POINTS + 1 }, (_, i) => ({ x: i % 7, y: i % 5 }))];
  assert.throws(() => fillContours(buffer, huge, 'nonzero', 1), /more than 100000 points/);
  assert.equal(lit(buffer), 0, 'a refused call drew nothing');
}

// Test 1h: through the drawing call with a token, and from a shape of @diorama/draw (the glue is the caller's): the same pixels twice.
{
  const make = () => {
    const buffer = new IndexedBuffer(12, 12);
    const d = createDrawing(buffer, palette);
    const star = Polygon.star(5, 5, 2).translate(6, 6);
    d.fillContours([star.toPoints()], 'nonzero', 'a');
    return buffer;
  };
  const first = make();
  assert.ok(lit(first) > 20 && lit(first) < 80, `a star of radius 5 is a handful of pixels, got ${lit(first)}`);
  assert.deepEqual([...make().data], [...first.data], 'the same shape fills the same pixels every time');
  assert.equal(first.get(6, 2), 1, 'the star has a point up');
  assert.equal(first.get(0, 0), 0);
  const d = createDrawing(new IndexedBuffer(4, 4), palette);
  assert.throws(() => d.fillContours([square(0, 0, 2, 2)], 'nonzero', 'nope' as never), /no token "nope"/, 'an unknown token is the usual Error');
}

console.log('✨ pixel raster tests passed.\n');
