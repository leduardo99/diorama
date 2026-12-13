/**
 * Autotile sets, the dither and the tile checks (PIX-01, PIX-02, CHK-02, D-12, D-13, D-15): the 256 blob masks reduce to exactly 47
 * and agree with the table of the source they come from; a blob set composes from 20 quarters, copied and never turned; the dither is
 * ordered, bounded and only between neighbouring steps of a ramp; and TL-01, TL-03 and TL-04 find what they cite and only that.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CheckInput } from '@diorama/core/checks';
import { BAYER_4X4_LEVELS } from '@diorama/core/noise';
import {
  BLOB_BITS, BLOB_MASKS, CLEAR, DITHER_LEVELS, EDGE_BITS, IndexedBuffer, QUADRANTS, QUADRANT_STATES, THRESHOLDS, composeBlob, coverageOf, definePixelTileSet, dither,
  mismatchesOf, paletteOf, quadrantState, reduceBlob, sameMaterial, seamsOf, tileCoverage, tileEdges, tileWrap, tokensOfLock, wangMasks, type CellGrid, type Quadrant, type QuadrantBuffers, type QuadrantState,
} from '@diorama/pixel';

console.log('🧪 Checking autotile sets, the dither and the tile checks ...\n');

const ROOT = resolve(import.meta.dirname, '..', '..');
const lock = JSON.parse(readFileSync(resolve(ROOT, 'tests/fixtures/pixel/style.lock.json'), 'utf8')) as Parameters<typeof paletteOf>[0] & { palette: { tokens: Record<string, string>; ramps: Record<string, string[]> } };
const palette = paletteOf(lock);

// Test 1: the reduction. A corner neighbour counts only when both edge neighbours beside it are set; the 256 masks reduce to 47, mask 0 among them.
{
  const reduced = new Set(Array.from({ length: 256 }, (_, mask) => reduceBlob(mask)));
  assert.equal(reduced.size, 47, '256 masks reduce to 47 tiles');
  assert.ok(reduced.has(0), 'the isolated tile (mask 0) is one of them');
  assert.deepEqual([...BLOB_MASKS], [...reduced].sort((a, b) => a - b), 'BLOB_MASKS is the reduced set, sorted');
  assert.equal(BLOB_MASKS.length, 47);
  for (let mask = 0; mask < 256; mask++) assert.equal(reduceBlob(reduceBlob(mask)), reduceBlob(mask), `reducing ${mask} twice is reducing it once`);
  assert.equal(reduceBlob(BLOB_BITS.NE), 0, 'a corner alone counts for nothing');
  assert.equal(reduceBlob(BLOB_BITS.N | BLOB_BITS.NE), BLOB_BITS.N, 'a corner beside an open edge counts for nothing');
  assert.equal(reduceBlob(BLOB_BITS.N | BLOB_BITS.E | BLOB_BITS.NE), BLOB_BITS.N | BLOB_BITS.E | BLOB_BITS.NE, 'a corner between two set edges counts');
  assert.equal(reduceBlob(255), 255, 'a tile among eight neighbours is its own');
  assert.throws(() => reduceBlob(256), /a mask is a whole number from 0 to 255, got 256/);
  assert.throws(() => reduceBlob(1.5), /whole number/);
  assert.deepEqual(wangMasks(), Array.from({ length: 16 }, (_, i) => i), 'a Wang set is the masks 0 to 15');
  assert.deepEqual(EDGE_BITS, { N: 1, E: 2, S: 4, W: 8 }, 'edge bits are the ones masksOf(\'edges\') of the scenery uses');

  // The source's own table (Boris the Brave, Tileset Roundup): its 47 keys, in his bit order (top left 1, top 2, top right 4, left 8, right 16,
  // bottom left 32, bottom 64, bottom right 128), remapped into Diorama's order, are exactly BLOB_MASKS.
  const BORIS = [0, 2, 8, 10, 11, 16, 18, 22, 24, 26, 27, 30, 31, 64, 66, 72, 74, 75, 80, 82, 86, 88, 90, 91, 94, 95, 104, 106, 107, 120, 122, 123, 126, 127, 208, 210, 214, 216, 218, 219, 222, 223, 248, 250, 251, 254, 255];
  const theirs: Array<[number, number]> = [[1, BLOB_BITS.NW], [2, BLOB_BITS.N], [4, BLOB_BITS.NE], [8, BLOB_BITS.W], [16, BLOB_BITS.E], [32, BLOB_BITS.SW], [64, BLOB_BITS.S], [128, BLOB_BITS.SE]];
  const remapped = BORIS.map((key) => theirs.reduce((mask, [bit, ours]) => (key & bit ? mask | ours : mask), 0)).sort((a, b) => a - b);
  assert.equal(BORIS.length, 47);
  assert.deepEqual(remapped, [...BLOB_MASKS], "the source's 47 masks, remapped into Diorama's bit order, are BLOB_MASKS");

  // The look of each quarter, by the two edge neighbours beside it and the corner between them.
  assert.equal(quadrantState(255, 'nw'), 'inner');
  assert.equal(quadrantState(BLOB_BITS.N | BLOB_BITS.W, 'nw'), 'notch', 'both edges set and the corner not');
  assert.equal(quadrantState(BLOB_BITS.W, 'nw'), 'edgeA', 'open horizontally only: the edge runs along the top');
  assert.equal(quadrantState(BLOB_BITS.N, 'nw'), 'edgeB', 'open vertically only: the edge runs along the left');
  assert.equal(quadrantState(0, 'nw'), 'outer');
  assert.equal(quadrantState(BLOB_BITS.E | BLOB_BITS.S | BLOB_BITS.SE, 'se'), 'inner');
  assert.equal(quadrantState(BLOB_BITS.E | BLOB_BITS.S, 'se'), 'notch');
  assert.equal(quadrantState(BLOB_BITS.NE, 'ne'), 'outer', 'a corner alone is not an edge');
  assert.throws(() => quadrantState(0, 'up' as never), /nw, ne, se or sw/);
}

// Test 2: composing. Twenty quarters, each marked by a pattern of its own, make 47 tiles; every quarter of every tile is the quarter its mask selects, copied (not turned).
{
  const half = 8;
  const buffers = {} as Record<Quadrant, Record<QuadrantState, IndexedBuffer>>;
  QUADRANTS.forEach((quadrant, q) => {
    buffers[quadrant] = {} as Record<QuadrantState, IndexedBuffer>;
    QUADRANT_STATES.forEach((state, s) => {
      const buffer = new IndexedBuffer(half, half);
      // A pattern that changes along both axes, so a flipped or turned copy would not equal it.
      for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) buffer.data[y * half + x] = 1 + (q * 5 + s) * 12 + ((x * 3 + y) % 11);
      buffers[quadrant][state] = buffer;
    });
  });
  const tiles = composeBlob(16, buffers as QuadrantBuffers);
  assert.equal(tiles.size, 47, '20 quarters make 47 tiles');
  assert.deepEqual([...tiles.keys()], [...BLOB_MASKS]);
  const origin: Record<Quadrant, [number, number]> = { nw: [0, 0], ne: [8, 0], se: [8, 8], sw: [0, 8] };
  for (const [mask, tile] of tiles) {
    assert.equal(tile.width, 16);
    for (const quadrant of QUADRANTS) {
      const wanted = buffers[quadrant][quadrantState(mask, quadrant)];
      for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
        assert.equal(tile.get(origin[quadrant][0] + x, origin[quadrant][1] + y), wanted.get(x, y), `mask ${mask}: the ${quadrant} quarter is the ${quadrantState(mask, quadrant)} drawing, copied`);
      }
    }
  }
  assert.throws(() => composeBlob(15, buffers as QuadrantBuffers), /size 15 is odd.*use an even size, such as 14 or 16/, 'an odd size is refused with a hint');
  assert.throws(() => composeBlob(12, buffers as QuadrantBuffers), /the nw inner quarter is 8x8, and a quarter of a 12 px tile is 6x6/, 'a quarter of the wrong size');
  const lacking = { ...buffers, ne: { ...buffers.ne, notch: undefined } } as unknown as QuadrantBuffers;
  assert.throws(() => composeBlob(16, lacking), /the ne quarter has no drawing for its notch look: a blob set is 4 quarters in 5 looks, 20 drawings/);
}

// Test 3: the tile set definitions: what they write to the atlas, and what they refuse.
{
  const tokens = ['green.1', 'amber.2'] as const;
  const matrix = (rows: string[]) => rows;
  const flat = (rowsOf: (char: string) => string[]) => ({ inner: rowsOf('a'), edgeA: rowsOf('b'), edgeB: rowsOf('a'), outer: rowsOf('b'), notch: rowsOf('a') });
  const quarter = (char: string) => matrix(Array.from({ length: 4 }, () => char.repeat(4)));
  const blob = definePixelTileSet({ lock, template: 'blob47', size: 8, legend: { a: tokens[0], b: tokens[1] }, quadrants: { nw: flat(quarter), ne: flat(quarter), se: flat(quarter), sw: flat(quarter) } });
  assert.equal(blob.frames, 47);
  assert.equal(blob.width, 8);
  const data = blob.data as { role: string; connect: string; maskBits: Record<string, number>; tiles: Array<{ frame: number; mask: number; variant: number }> };
  assert.equal(data.role, 'tile');
  assert.equal(data.connect, 'blob');
  assert.deepEqual(data.maskBits, { N: 1, NE: 2, E: 4, SE: 8, S: 16, SW: 32, W: 64, NW: 128 }, 'the bits are named like the edge and corner bits of the scenery');
  assert.equal(data.tiles.length, 256, 'all 256 raw masks are listed');
  for (const entry of data.tiles) assert.equal(entry.frame, BLOB_MASKS.indexOf(reduceBlob(entry.mask)), `mask ${entry.mask} points at the frame of its reduced mask`);
  assert.deepEqual(data.tiles.map((entry) => entry.mask), Array.from({ length: 256 }, (_, i) => i));
  // The tile of mask 255 is all `a`; the isolated tile (mask 0) is the four outer quarters, all `b`.
  const at = (mask: number) => blob.renderCell(BLOB_MASKS.indexOf(mask), 0);
  assert.ok(at(255).data.every((index) => index === palette.index('green.1')), 'the solid tile is the inner drawings');
  assert.ok(at(0).data.every((index) => index === palette.index('amber.2')), 'the isolated tile is the outer drawings');

  // With mirrorOk only the north west quarter is drawn, and the others are its mirrors.
  const asymmetric = (char: string) => ['ab..', 'a...', '....', '....'].map((row) => row.replace(/a/g, char));
  const mirrored = definePixelTileSet({
    lock, template: 'blob47', size: 8, mirrorOk: true, legend: { a: 'green.1', b: 'amber.2' },
    quadrants: { nw: { inner: asymmetric('a'), edgeA: asymmetric('a'), edgeB: asymmetric('a'), outer: asymmetric('a'), notch: asymmetric('a') } },
  });
  const solid = mirrored.renderCell(BLOB_MASKS.indexOf(255), 0);
  assert.equal(solid.get(0, 0), palette.index('green.1'), 'nw quarter as drawn');
  assert.equal(solid.get(7, 0), palette.index('green.1'), 'ne quarter is the mirror: the same pixel at the other corner');
  assert.equal(solid.get(1, 0), palette.index('amber.2'), 'nw: b at (1, 0)');
  assert.equal(solid.get(6, 0), palette.index('amber.2'), 'ne: mirrored to (6, 0)');
  assert.equal(solid.get(0, 7), palette.index('green.1'), 'sw quarter is flipped top to bottom');
  assert.equal(solid.get(7, 7), palette.index('green.1'), 'se quarter is flipped both ways');

  assert.throws(() => definePixelTileSet({ lock, template: 'blob47', size: 15, mirrorOk: true, legend: {}, quadrants: { nw: flat(quarter) } }), /a blob set has an even size.*15 is odd: use 14 or 16/);
  assert.throws(() => definePixelTileSet({ lock, template: 'blob47', size: 8, legend: { a: 'green.1', b: 'amber.2' }, quadrants: { nw: flat(quarter) } }), /a blob set draws 20 quarters.*15 are missing: ne\.inner, ne\.edgeA/);
  assert.throws(() => definePixelTileSet({ lock, template: 'blob47', size: 8, quadrants: { nw: flat(quarter), ne: flat(quarter), se: flat(quarter), sw: flat(quarter) } }).renderCell(0, 0), /an ASCII matrix and the set has no legend/);
  assert.throws(() => definePixelTileSet({ lock, template: 'diamond' as never, size: 8 } as never), /template is 'blob47'.*or 'wang16'/);

  const wangTiles = Object.fromEntries(wangMasks().map((mask) => [mask, ({ rect }: { rect: (x: number, y: number, w: number, h: number, t: 'green.1') => void }) => rect(0, 0, 4, 4, 'green.1')]));
  const wang = definePixelTileSet({ lock, template: 'wang16', size: 4, tiles: wangTiles as never });
  assert.equal(wang.frames, 16);
  const wangData = wang.data as { connect: string; maskBits: Record<string, number>; tiles: Array<{ frame: number; mask: number }> };
  assert.equal(wangData.connect, 'edges');
  assert.deepEqual(wangData.maskBits, { N: 1, E: 2, S: 4, W: 8 });
  assert.deepEqual(wangData.tiles.map((entry) => entry.mask), wangMasks());
  assert.deepEqual(wangData.tiles.map((entry) => entry.frame), wangMasks());
  const { 5: _five, 10: _ten, ...lacking } = wangTiles;
  assert.throws(() => definePixelTileSet({ lock, template: 'wang16', size: 4, tiles: lacking as never }), /a wang16 set draws all 16 tiles and 2 are missing: masks 5, 10/);
  assert.throws(() => definePixelTileSet({ lock, template: 'wang16', size: 4, tiles: { ...wangTiles, 16: wangTiles[0] } as never }), /tiles has "16"/);
}

// Test 4: the dither. Level 0 is tokenA alone, 16 is tokenB alone, 8 is the checker of the integer matrix; neighbouring steps of a ramp only; whole levels only; the region only.
{
  const index = (token: string) => palette.index(token);
  const ramps = lock.palette.ramps;
  const fresh = () => new IndexedBuffer(8, 8);
  const count = (buffer: IndexedBuffer, token: string) => [...buffer.data].filter((value) => value === index(token)).length;

  const none = fresh();
  dither(none, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.2', 0);
  assert.equal(count(none, 'blue.1'), 64, 'level 0 paints only tokenA');
  const all = fresh();
  dither(all, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.2', DITHER_LEVELS);
  assert.equal(count(all, 'blue.2'), 64, 'level 16 paints only tokenB');
  const half = fresh();
  dither(half, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.2', 8);
  assert.equal(count(half, 'blue.2'), 32, 'level 8 is half of each');
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) assert.equal(half.get(x, y), 8 > BAYER_4X4_LEVELS[y & 3][x & 3] ? index('blue.2') : index('blue.1'), `(${x}, ${y}) follows the integer matrix`);
  for (let level = 0; level <= 16; level++) {
    const b = fresh();
    dither(b, palette, ramps, { x: 0, y: 0, w: 4, h: 4 }, 'blue.1', 'blue.2', level);
    assert.equal([...b.data].filter((value) => value === index('blue.2')).length, level, `level ${level} paints ${level} of the 16 pixels of one repeat of the matrix`);
  }
  // The order of the tokens is not the order of the ramp: the same pattern, the other way round.
  const reversed = fresh();
  dither(reversed, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.2', 'blue.1', 8);
  assert.equal(count(reversed, 'blue.1'), 32);

  // Only the region is touched, and a region past the buffer is clipped.
  const inRegion = fresh();
  dither(inRegion, palette, ramps, { x: 2, y: 2, w: 3, h: 3 }, 'blue.1', 'blue.2', 8);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const inside = x >= 2 && x < 5 && y >= 2 && y < 5;
    assert.equal(inRegion.get(x, y) !== 0, inside, `(${x}, ${y}) ${inside ? 'is in' : 'is outside'} the region`);
  }
  const clipped = fresh();
  dither(clipped, palette, ramps, { x: 6, y: 6, w: 10, h: 10 }, 'blue.1', 'blue.2', 0);
  assert.equal(count(clipped, 'blue.1'), 4, 'a region past the edge is clipped');
  const mask = fresh();
  mask.set(1, 1, 1);
  mask.set(2, 1, 1);
  const masked = fresh();
  dither(masked, palette, ramps, mask, 'blue.1', 'blue.2', 16);
  assert.equal([...masked.data].filter((value) => value !== 0).length, 2, 'a mask buffer names the pixels');
  assert.throws(() => dither(fresh(), palette, ramps, new IndexedBuffer(4, 4), 'blue.1', 'blue.2', 4), /the region mask is 4x4 and the buffer is 8x8/);

  // Refusals: nothing is drawn.
  const untouched = fresh();
  assert.throws(() => dither(untouched, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.3', 8), /"blue.1" and "blue.3" are not next to each other on one ramp.*"blue" runs blue\.0, blue\.1, blue\.2, blue\.3/);
  assert.throws(() => dither(untouched, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'green.1', 8), /not next to each other on one ramp/);
  assert.throws(() => dither(untouched, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.1', 8), /not next to each other/);
  assert.throws(() => dither(untouched, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.2', 8.5), /level must be a whole number, got 8\.5/);
  assert.throws(() => dither(untouched, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.2', 17), /level is a whole number from 0 to 16, got 17/);
  assert.throws(() => dither(untouched, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.2', -1), /from 0 to 16/);
  assert.throws(() => dither(untouched, palette, ramps, { x: 0.5, y: 0, w: 8, h: 8 }, 'blue.1', 'blue.2', 4), /region\.x must be a whole number/);
  assert.throws(() => dither(untouched, palette, ramps, { x: 0, y: 0, w: 8, h: 8 }, 'blue.1', '#4993cd', 4), /no token "#4993cd"/);
  assert.ok(untouched.data.every((value) => value === 0), 'a refused dither drew nothing');

  // The one matrix: this package has no matrix of its own (the no-duplicates test holds the whole repository to it).
  assert.equal(readFileSync(resolve(ROOT, 'packages/pixel/src/dither.ts'), 'utf8').includes('[0, 8, 2, 10]'), false, 'dither.ts imports the matrix and does not write it');

  // Through a drawing: ctx.dither reads the ramps of the lock through the recorder, so the sheet's read-set lists them.
  const asset = definePixelTileSet({
    lock, template: 'wang16', size: 4,
    tiles: Object.fromEntries(wangMasks().map((mask) => [mask, (ctx: { dither: (r: { x: number; y: number; w: number; h: number }, a: 'blue.1', b: 'blue.2', l: number) => void }) => ctx.dither({ x: 0, y: 0, w: 4, h: 4 }, 'blue.1', 'blue.2', 8)])) as never,
  });
  const cell = asset.renderCell(0, 0);
  assert.equal([...cell.data].filter((value) => value === index('blue.2')).length, 8);
  assert.ok(asset.reads().includes('palette.ramps'), 'the ramps the dither read are in the sheet\'s read-set (LOCK-03)');
}

// Test 5: the checks, on the pure functions and on small sets made by hand.
{
  // Grids and the lock's materials.
  const tokens = tokensOfLock(lock);
  const key = (token: string): number => tokens.get(token)!;
  const flat = (width: number, height: number, fill: number): CellGrid => ({ width, height, key: new Int32Array(width * height).fill(fill) });
  const same = sameMaterial(lock);
  assert.ok(same(key('blue.1'), key('blue.1')), 'one color is one material');
  assert.ok(same(key('blue.1'), key('blue.2')), 'two steps of one ramp are one material: a dither is not a seam');
  assert.ok(same(key('blue.0'), key('blue.3')), 'any two steps of a ramp');
  assert.ok(!same(key('blue.1'), key('green.1')), 'two ramps are two materials');
  assert.ok(same(CLEAR, CLEAR), 'two clear pixels agree');
  assert.ok(!same(CLEAR, key('blue.1')), 'clear against drawn is a step');

  // TL-01: rows and columns whose two ends disagree on opacity.
  const grid = flat(4, 4, key('green.1'));
  assert.deepEqual(seamsOf(grid), { rows: [], columns: [] }, 'a full tile has no seam');
  const bitten = flat(4, 4, key('green.1'));
  bitten.key[1 * 4 + 0] = CLEAR;
  bitten.key[0 * 4 + 2] = CLEAR;
  assert.deepEqual(seamsOf(bitten), { rows: [1], columns: [2] }, 'row 1 differs at left and right, column 2 at top and bottom');
  const wrapped = flat(4, 4, key('green.1'));
  wrapped.key[1 * 4 + 0] = CLEAR;
  wrapped.key[1 * 4 + 3] = CLEAR;
  assert.deepEqual(seamsOf(wrapped), { rows: [], columns: [] }, 'clear at both ends of a row is a tile that wraps');
  assert.equal(THRESHOLDS['TL-01'], 0);

  // TL-03: the table of a blob set and of an edges set.
  const full = new Map(Array.from({ length: 256 }, (_, mask) => [mask, BLOB_MASKS.indexOf(reduceBlob(mask))] as const));
  assert.deepEqual(coverageOf('blob', full), { missing: [], wrong: [] }, 'the composer\'s own table is complete');
  const lacking = new Map(full);
  lacking.delete(37);
  lacking.delete(254);
  assert.deepEqual(coverageOf('blob', lacking), { missing: [37, 254], wrong: [] });
  const crossed = new Map(full);
  crossed.set(3, (full.get(3) ?? 0) + 1);
  assert.deepEqual(coverageOf('blob', crossed), { missing: [], wrong: [3] }, 'a raw mask that points away from the tile of its reduced mask');
  assert.deepEqual(coverageOf('edges', new Map(wangMasks().map((mask) => [mask, mask] as const))), { missing: [], wrong: [] });
  assert.deepEqual(coverageOf('edges', new Map(wangMasks().filter((mask) => mask !== 5).map((mask) => [mask, mask] as const))), { missing: [5], wrong: [] });
  assert.deepEqual(coverageOf('edges', new Map()).missing.length, 16, 'no table at all lacks every mask');

  // TL-04: tiles of one flat color each, so the joins are the colors of the two sides.
  const wang16 = (colorOf: (mask: number) => number, frame = (mask: number) => mask): ReturnType<typeof mismatchesOf> =>
    mismatchesOf('edges', new Map(wangMasks().map((mask) => [mask, frame(mask)] as const)), (f) => flat(3, 3, colorOf(f)), same);
  assert.deepEqual(wang16(() => key('blue.1')), [], 'tiles of one material meet everywhere');
  assert.deepEqual(wang16((f) => (f % 2 ? key('blue.1') : key('blue.2'))), [], 'a different step of one ramp is the same material');
  const joins = wang16((f) => (f === 3 ? key('green.1') : key('blue.1')));
  assert.ok(joins.length > 0, 'a tile of another ramp does not meet its neighbours');
  assert.ok(joins.every((join) => (join.first === 3) !== (join.second === 3) || join.first === 3), 'every join names the odd tile on one side');
  // Only joins that can happen are tried: a tile open to the east is laid beside tiles open to the west, and never beside one that is not.
  const asked = new Set(wang16((f) => (f === 3 ? key('green.1') : key('blue.1'))).filter((join) => join.edge === 'east').map((join) => join.secondMask));
  assert.ok([...asked].every((mask) => (mask & EDGE_BITS.W) !== 0), 'the right tile of a pair is open to the west');
  // A blob set: the pairs tried are real placements. Every pair's masks agree about the cells they share.
  const frames = new Map(Array.from({ length: 256 }, (_, mask) => [mask, mask] as const));
  const all = mismatchesOf('blob', frames, (f) => flat(2, 2, f === 7 ? key('green.1') : key('blue.1')), same);
  for (const join of all) {
    const [a, b] = [join.firstMask, join.secondMask];
    if (join.edge === 'east') {
      assert.ok(a & BLOB_BITS.E && b & BLOB_BITS.W, 'side by side: open to each other');
      assert.equal(Boolean(a & BLOB_BITS.NE), Boolean(b & BLOB_BITS.N), 'the cell north east of the left is the cell north of the right');
      assert.equal(Boolean(a & BLOB_BITS.SE), Boolean(b & BLOB_BITS.S));
      assert.equal(Boolean(a & BLOB_BITS.N), Boolean(b & BLOB_BITS.NW));
      assert.equal(Boolean(a & BLOB_BITS.S), Boolean(b & BLOB_BITS.SW));
    } else {
      assert.ok(a & BLOB_BITS.S && b & BLOB_BITS.N, 'one above the other: open to each other');
      assert.equal(Boolean(a & BLOB_BITS.SE), Boolean(b & BLOB_BITS.E));
      assert.equal(Boolean(a & BLOB_BITS.SW), Boolean(b & BLOB_BITS.W));
      assert.equal(Boolean(a & BLOB_BITS.E), Boolean(b & BLOB_BITS.NE));
      assert.equal(Boolean(a & BLOB_BITS.W), Boolean(b & BLOB_BITS.NW));
    }
  }
  assert.ok(all.length > 0, 'the odd tile is found in joins');
  // The facing pixels, one by one: an edge that is clear in one place and drawn in the same place of its neighbour.
  const stripe = (f: number): CellGrid => {
    const g = flat(3, 3, key('green.1'));
    if (f === 2) g.key[1 * 3 + 2] = CLEAR; // tile 2: the east column is clear at row 1
    return g;
  };
  const one = mismatchesOf('edges', new Map(wangMasks().map((mask) => [mask, mask] as const)), stripe, same).filter((join) => join.first === 2 && join.edge === 'east');
  assert.ok(one.length > 0 && one.every((join) => join.at === 1), 'the first pixel that differs is at row 1');

  // The checks as they run: nothing to say about a sheet that is not a tile set or does not repeat.
  const empty: CheckInput = { sheet: 'props/x', width: 0, height: 0, scale: 1, pixels: new Uint8Array(0), indices: null, palette: null, cells: [], atlas: { meta: { data: { role: 'prop' } }, frames: {} }, lock };
  for (const check of [tileWrap, tileCoverage, tileEdges]) {
    assert.deepEqual(check.run(empty), [], `${check.id}: a sheet that is not a tile set raises nothing`);
    assert.equal(check.tier, 'A1');
    assert.equal(check.scope, 'sheet');
  }
  const noTable = tileCoverage.run({ ...empty, atlas: { meta: { data: { role: 'tile', connect: 'edges' } }, frames: {} } });
  assert.equal(noTable.length, 1, 'an edges set with no table lacks every mask');
  assert.equal(noTable[0].measured, 16);
  assert.equal(noTable[0].rule, 'TL-03');
  assert.deepEqual(tileCoverage.run({ ...empty, atlas: { meta: { data: { role: 'scene', connect: 'corners' } }, frames: {} } }), [], 'a corners set is not judged here');
}

console.log('✨ autotile checks passed.\n');
