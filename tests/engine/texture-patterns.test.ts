/**
 * The surface pattern library of `@diorama/volume` (D-36, D-20, PNT-01 narrowed by D-42).
 *
 * A pattern is geometry in the face's own plane: it must be the same for the same seed, the same whatever region of the
 * face is asked for (a cell is addressed by a hash of the seed and its cell, never by a stream), exactly periodic when
 * it is given a tile, and it must name ramp offsets and roles only, never a color or an alpha. The module draws nothing,
 * so it imports no canvas.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  blocks,
  cellHash,
  cobble,
  defineSurfacePattern,
  grain,
  listSurfacePatterns,
  planks,
  shingle,
  surfacePattern,
  weave,
  type GrainOptions,
  type Mark,
  type PatternOptions,
  type PatternRegion,
  type PlanksOptions,
  type SurfacePattern,
} from '@diorama/volume';

console.log('🧪 Checking the surface patterns ...\n');

const PATTERNS: Array<[string, SurfacePattern<never>]> = [
  ['cobble', cobble as SurfacePattern<never>],
  ['shingle', shingle as SurfacePattern<never>],
  ['planks', planks as SurfacePattern<never>],
  ['blocks', blocks as SurfacePattern<never>],
  ['weave', weave as SurfacePattern<never>],
  ['grain', grain as SurfacePattern<never>],
];

/** Calls a pattern whatever its option type is. */
const run = (pattern: SurfacePattern<never>, seed: number | string, options: PlanksOptions & GrainOptions, region: PatternRegion): Mark[] =>
  (pattern as unknown as SurfacePattern)(seed, options, region);

const EPS = 1e-9;
const CELL = [0.25, 0.2] as [number, number];
const REGION: PatternRegion = { u0: 0.1, v0: 0.05, u1: 1.3, v1: 0.9 };

// ---------------------------------------------------------------------------------------------
// 0. The hash of a cell.
// ---------------------------------------------------------------------------------------------

assert.equal(cellHash(7, 3, -2), cellHash(7, 3, -2), 'a cell hashes to the same word twice');
assert.ok(Number.isInteger(cellHash('crate', 1, 1)) && cellHash('crate', 1, 1) >= 0 && cellHash('crate', 1, 1) < 2 ** 32, 'a hash is an unsigned 32-bit word');
assert.notEqual(cellHash(7, 3, 4), cellHash(7, 4, 3), 'the cell (3, 4) is not the cell (4, 3)');
assert.notEqual(cellHash(7, 3, 4), cellHash(8, 3, 4), 'another seed hashes the cell to another word');
assert.notEqual(cellHash('a', 0, 0), cellHash('b', 0, 0), 'a string seed counts too');
assert.notEqual(cellHash(7, 0, 0), cellHash(7, 0, 1), 'neighbouring cells differ');

// ---------------------------------------------------------------------------------------------
// 1-4. Every pattern: determinism, bounds, vertex counts, ramp offsets and roles only.
// ---------------------------------------------------------------------------------------------

const MARK_KEYS = ['cell', 'points', 'role', 'shade', 'shape'];
for (const [name, pattern] of PATTERNS) {
  const options: PatternOptions = { size: CELL };
  const first = run(pattern, 11, options, REGION);
  assert.ok(first.length > 6, `${name}: draws marks over a region of ${REGION.u1 - REGION.u0} by ${REGION.v1 - REGION.v0}`);
  assert.deepEqual(run(pattern, 11, options, REGION), first, `${name}: the same seed gives the same marks`);
  assert.notDeepEqual(run(pattern, 12, options, REGION), first, `${name}: another seed gives other marks`);
  assert.deepEqual(run(pattern, 'roof', options, REGION), run(pattern, 'roof', options, REGION), `${name}: a string seed is deterministic`);

  for (const m of first) {
    assert.deepEqual(Object.keys(m).filter(key => key !== 'out').sort(), MARK_KEYS, `${name}: a mark carries a shape, points, shade, role and cell, and no color or alpha`);
    if (m.out) assert.ok(m.role === 'bevel' && Math.abs(Math.hypot(...m.out) - 1) < EPS, `${name}: only a lip says which way it faces, as a unit vector`);
    assert.ok([-1, 0, 1].includes(m.shade), `${name}: shade is -1, 0 or 1 (got ${m.shade})`);
    assert.ok(['body', 'joint', 'bevel'].includes(m.role), `${name}: role is body, joint or bevel (got ${m.role})`);
    if (m.shape === 'poly') assert.ok(m.points.length >= 3 && m.points.length <= 10, `${name}: a polygon has 3 to 10 vertices (got ${m.points.length})`);
    else assert.ok(m.shape === 'line' && m.points.length >= 2 && m.points.length <= 3, `${name}: a line has 2 or 3 points`);
    // The lines between bodies are uneven, so a body may be half a cell larger than its cell each way.
    for (const [u, v] of m.points) {
      assert.ok(Number.isFinite(u) && Number.isFinite(v), `${name}: every point is a finite number`);
      assert.ok(u >= REGION.u0 - 1.5 * CELL[0] - EPS && u <= REGION.u1 + 1.5 * CELL[0] + EPS, `${name}: u ${u} lies inside the region grown by a cell and a half`);
      assert.ok(v >= REGION.v0 - 1.5 * CELL[1] - EPS && v <= REGION.v1 + 1.5 * CELL[1] + EPS, `${name}: v ${v} lies inside the region grown by a cell and a half`);
    }
  }

  // 2. Cell addressing: two overlapping regions give identical marks on the cells they share.
  const other: PatternRegion = { u0: 0.6, v0: 0.4, u1: 1.9, v1: 1.3 };
  const byCell = (marks: Mark[]) => {
    const cells = new Map<string, Mark[]>();
    for (const m of marks) cells.set(m.cell.join(','), [...(cells.get(m.cell.join(',')) ?? []), m]);
    return cells;
  };
  const a = byCell(first);
  const b = byCell(run(pattern, 11, options, other));
  const shared = [...a.keys()].filter(key => b.has(key));
  assert.ok(shared.length >= 4, `${name}: the two regions share cells (${shared.length})`);
  for (const key of shared) assert.deepEqual(a.get(key), b.get(key), `${name}: cell ${key} gives the same marks whichever region is asked for`);

  // 3. Periodicity: with a tile, the marks of the second tile are those of the first, moved by one tile in u.
  const tiled: PatternOptions = { size: CELL, tile: [1, 1] };
  const left = run(pattern, 5, tiled, { u0: 0, v0: 0, u1: 1, v1: 1 });
  const right = run(pattern, 5, tiled, { u0: 1, v0: 0, u1: 2, v1: 1 });
  assert.ok(left.length > 6, `${name}: a tile has marks`);
  assert.equal(right.length, left.length, `${name}: the second tile has as many marks as the first`);
  left.forEach((m, k) => {
    const n = right[k];
    assert.ok(n.shape === m.shape && n.role === m.role && n.shade === m.shade && n.cell[1] === m.cell[1], `${name}: mark ${k} repeats with the same shape, role, shade and row`);
    assert.equal(n.points.length, m.points.length, `${name}: mark ${k} repeats with the same points`);
    m.points.forEach(([u, v], p) => {
      assert.ok(Math.abs(n.points[p][0] - (u + 1)) < EPS && Math.abs(n.points[p][1] - v) < EPS, `${name}: mark ${k} point ${p} repeats one tile to the right`);
    });
  });
  const down = run(pattern, 5, tiled, { u0: 0, v0: 1, u1: 1, v1: 2 });
  assert.equal(down.length, left.length, `${name}: the tile below has as many marks`);
  left.forEach((m, k) => {
    m.points.forEach(([u, v], p) => {
      assert.ok(Math.abs(down[k].points[p][0] - u) < EPS && Math.abs(down[k].points[p][1] - (v + 1)) < EPS, `${name}: mark ${k} point ${p} repeats one tile down`);
    });
  });
  // Without a tile the surface does not repeat.
  const plainLeft = run(pattern, 5, options, { u0: 0, v0: 0, u1: 1, v1: 1 });
  const plainRight = run(pattern, 5, options, { u0: 1, v0: 0, u1: 2, v1: 1 });
  assert.notDeepEqual(
    plainRight.map(m => [m.shade, m.points.map(([u, v]) => [Math.round((u - 1) * 1e6), Math.round(v * 1e6)])]),
    plainLeft.map(m => [m.shade, m.points.map(([u, v]) => [Math.round(u * 1e6), Math.round(v * 1e6)])]),
    `${name}: with no tile, the next stretch of the face has other marks`,
  );
}

// ---------------------------------------------------------------------------------------------
// 5. What each pattern says of its material.
// ---------------------------------------------------------------------------------------------

// A staggered pattern keeps its stagger across the seam of a tile: it has an even number of rows (weave: columns too).
const rowsOf = (marks: Mark[]) => new Set(marks.map(m => m.cell[1])).size;
const columnsOf = (marks: Mark[]) => new Set(marks.map(m => m.cell[0])).size;
const oneTile = { u0: 0, v0: 0, u1: 1, v1: 1 };
assert.equal(rowsOf(run(shingle as SurfacePattern<never>, 1, { size: CELL, tile: [1, 1] }, { ...oneTile, v1: 0.95 })) % 2, 0, 'shingle: a tile of five rows grows to six, so the half-tile stagger meets itself');
assert.equal(rowsOf(run(weave as SurfacePattern<never>, 1, { size: [0.2, 0.2], tile: [1, 1] }, oneTile)) % 2, 0, 'weave: a tile has an even number of rows');
assert.equal(columnsOf(run(weave as SurfacePattern<never>, 1, { size: [0.2, 0.2], tile: [1, 1] }, oneTile)) % 2, 0, 'weave: a tile has an even number of columns');

const lips = run(shingle as SurfacePattern<never>, 3, { size: CELL }, REGION).filter(m => m.role === 'bevel');
assert.ok(lips.length > 0, 'shingle: has lower lips');
assert.ok(lips.every(m => m.shape === 'poly' && m.shade >= 0), 'shingle: a lower lip is a polygon, role bevel');
const tiles = run(shingle as SurfacePattern<never>, 3, { size: CELL }, REGION).filter(m => m.role === 'body');
tiles.forEach((m, k) => assert.equal(m.shade + lips[k].shade, 1, 'shingle: a lip is a step apart from its tile: lighter than a plain one, darker than a light one'));

const stones = run(cobble as SurfacePattern<never>, 3, { size: CELL }, REGION);
const bodies = stones.filter(m => m.role === 'body');
assert.ok(bodies.some(m => m.shade === 0) && bodies.some(m => m.shade === 1), 'cobble: some stones are plain and some lighter');
assert.ok(new Set(bodies.map(m => m.points.length)).size > 1 && bodies.every(m => m.points.length <= 7), 'cobble: the stones do not all have the same number of sides, and at most seven');

// A body one step darker than the face would have the color of the joints and read as a hole.
for (const [name, pattern] of PATTERNS.filter(([name]) => name !== 'planks')) {
  const dark = run(pattern, 3, { size: CELL }, REGION).filter(m => m.role === 'body' && m.shape === 'poly' && m.shade < 0);
  assert.equal(dark.length, 0, `${name}: no body takes the step of the joints`);
}

// No uniform grid: the sizes of the bodies differ, and no two bodies of a surface overlap.
const area = (points: Array<[number, number]>) => Math.abs(points.reduce((sum, [x, y], k) => { const [p, q] = points[(k + 1) % points.length]; return sum + x * q - p * y; }, 0)) / 2;
/** Whether some side of either polygon separates them (both convex). */
const apart = (a: Array<[number, number]>, b: Array<[number, number]>) => [a, b].some((poly, side) => {
  const other = side ? a : b;
  return poly.some(([x, y], k) => {
    const [p, q] = poly[(k + 1) % poly.length];
    const at = ([u, v]: [number, number]) => (p - x) * (v - y) - (q - y) * (u - x);
    const inner = Math.sign(poly.reduce((sum, point) => sum + at(point), 0));
    return other.every(point => at(point) * inner <= 1e-9);
  });
});
for (const [name, pattern] of [['cobble', cobble], ['blocks', blocks]] as Array<[string, SurfacePattern<never>]>) {
  for (const seed of [1, 2, 3, 4, 5]) {
    const polys = run(pattern, seed, { tile: [2, 1.5] }, { u0: 0, v0: 0, u1: 2, v1: 1.5 }).filter(m => m.role === 'body').map(m => m.points);
    const sizes = polys.map(area).sort((x, y) => x - y);
    assert.ok(sizes[Math.floor(sizes.length * 0.9)] > 1.35 * sizes[Math.floor(sizes.length * 0.1)], `${name}: large stones are clearly larger than small ones`);
    polys.forEach((a, i) => polys.slice(i + 1).forEach(b => assert.ok(apart(a, b), `${name}: two stones never overlap (seed ${seed})`)));
  }
}

// The heights of the courses come from `rows`: two faces with other seeds and the same rows have courses that meet.
const levels = (seed: number, rows: number) => {
  const marks = blocks(seed, { tile: [1, 1.25], rows, gap: 0.02 }, { u0: 0, v0: 0, u1: 1, v1: 1.25 }).filter(m => m.role === 'body');
  return [1, 2, 3, 4].map(j => Math.min(...marks.filter(m => m.cell[1] === j).flatMap(m => m.points.map(p => p[1]))));
};
levels(1, 7).forEach((v, j) => assert.ok(Math.abs(v - levels(2, 7)[j]) < 0.02, 'blocks: the same rows seed gives the same courses under another seed'));
assert.ok(levels(1, 7).some((v, j) => Math.abs(v - levels(1, 8)[j]) > 0.02), 'blocks: another rows seed gives other courses');

const knotted = run(planks as SurfacePattern<never>, 3, { size: [1, 0.25], knots: 1 }, REGION);
const knotless = run(planks as SurfacePattern<never>, 3, { size: [1, 0.25], knots: 0 }, REGION);
assert.ok(knotted.length > knotless.length, 'planks: the knots option adds knots');

const strokes = run(grain as SurfacePattern<never>, 3, { size: [0.5, 0.1], strokes: 3 }, REGION);
assert.ok(strokes.every(m => m.shape === 'line'), 'grain: draws lines');
assert.ok(strokes.length > run(grain as SurfacePattern<never>, 3, { size: [0.5, 0.1], strokes: 1 }, REGION).length, 'grain: more strokes per cell, more marks');

const threads = run(weave as SurfacePattern<never>, 3, { size: 0.1 }, REGION);
assert.ok(threads.some(m => m.role === 'joint') && threads.some(m => m.role === 'body'), 'weave: a thread on top and its crease');

const courses = run(blocks as SurfacePattern<never>, 3, { size: [0.5, 0.25] }, REGION);
assert.ok(courses.some(m => m.role === 'bevel'), 'blocks: the blocks have a lit edge');

assert.throws(() => cobble(1, { size: 0 }, REGION), /size must be greater than 0/, 'a cell of no size is refused');
assert.throws(() => cobble(1, { tile: [0, 1] }, REGION), /tile must be greater than 0/, 'a tile of no size is refused');

// ---------------------------------------------------------------------------------------------
// 6. defineSurfacePattern.
// ---------------------------------------------------------------------------------------------

assert.deepEqual(listSurfacePatterns().slice(0, 6), ['cobble', 'shingle', 'planks', 'blocks', 'weave', 'grain'], 'the six built-in patterns are registered');
assert.equal(surfacePattern('cobble'), cobble, 'a registered pattern is found by name');
assert.throws(() => surfacePattern('marble'), /unknown pattern "marble"[\s\S]*cobble/, 'an unknown pattern throws and lists the registered ones');

const dots: SurfacePattern = (_seed, _options, region) => [{ shape: 'line', points: [[region.u0, region.v0], [region.u1, region.v1]], shade: 0, role: 'body', cell: [0, 0] }];
assert.equal(defineSurfacePattern('test-dots', dots), dots, 'defineSurfacePattern returns the pattern');
assert.ok(listSurfacePatterns().includes('test-dots'), 'a defined pattern is listed');
assert.equal(surfacePattern('test-dots'), dots, 'a defined pattern is found by name');
assert.doesNotThrow(() => defineSurfacePattern('test-dots', dots), 'defining the same function again is silent, so a reloaded module can run twice');
assert.throws(() => defineSurfacePattern('test-dots', () => []), /"test-dots" is already a surface pattern/, 'a name taken by another function is refused');
assert.throws(() => defineSurfacePattern('cobble', dots), /"cobble" is already a surface pattern/, 'a built-in name is refused');
assert.throws(() => defineSurfacePattern('', dots), /non-empty string/, 'an empty name is refused');

// ---------------------------------------------------------------------------------------------
// 7. The module is numbers in, marks out: no canvas, no clock, no unseeded random.
// ---------------------------------------------------------------------------------------------

const source = readFileSync('packages/volume/src/patterns.ts', 'utf8');
const imports = [...source.matchAll(/^import[^;]*from '([^']+)'/gm)].map(match => match[1]);
assert.ok(imports.length > 0 && imports.every(from => from === '@diorama/core/random' || from === '@diorama/core/noise'), `patterns.ts imports only @diorama/core/random and /noise (got ${imports.join(', ')})`);
assert.ok(!/CanvasRenderingContext2D|Math\.random|Date\.now|new Date/.test(source), 'patterns.ts has no canvas, no Math.random and no clock');

console.log('✨ @diorama/volume surface pattern tests passed.\n');
