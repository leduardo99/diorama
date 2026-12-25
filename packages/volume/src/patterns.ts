/**
 * Surface patterns: the geometry a painted material draws on a face (D-36, D-20).
 *
 * A pattern is numbers in, marks out. It owns no canvas and no color: it says where the stones, tiles, boards, blocks,
 * threads and grain strokes of a surface are, in the face's own plane (`u` along the width, `v` growing downward, both
 * in world units), and how each mark relates to the face's ramp (`shade`: one step darker, the same or one lighter) and
 * to its job (`role`). The finish of a face reads the marks, picks ramp steps from the lock's light and paints them.
 * A mark never names a color or an alpha, so a finish can only paint opaque, neighbouring steps of the ramp (D-12).
 *
 * Every mark is addressed by its cell. `cellHash(seed, i, j)` mixes the seed and the cell into one 32-bit word, and a
 * cell draws only from `createRng` seeded with that word, never from a stream that runs across the region. So a cell
 * gives the same marks whichever region is asked for (culling or clipping a face never moves a stone), and a pattern
 * given a `tile` wraps the cell indices around it and repeats exactly at the tile size, so a face wider than the tile
 * is covered by copies of the same marks.
 *
 * Culling of marks smaller than a pixel is the finish's job at draw time, not this module's.
 * The library lives in `@diorama/volume` because its only consumers are the finishes of volume faces; a later move to
 * `@diorama/core` would be a relocation, since nothing here touches a canvas.
 */

import { createRng, type Rng } from '@diorama/core/random';

/** How a mark sits against the face's ramp: one step darker (-1), the face's own step (0) or one step lighter (1). */
export type MarkShade = -1 | 0 | 1;

/** What a mark is: `body` is a stone, board or thread; `joint` is a seam or a gap between bodies; `bevel` is a lit lip or edge. */
export type MarkRole = 'body' | 'joint' | 'bevel';

/** One drawn piece of a surface: a closed polygon (3 to 10 points) or an open line (2 to 3 points), in world units. A lip lists its outer edge first: two thirds of its points. */
export interface Mark {
  shape: 'poly' | 'line';
  points: Array<[number, number]>;
  shade: MarkShade;
  role: MarkRole;
  /** The cell the mark belongs to. Rows that are staggered shift their cells, so a cell is not always aligned to the grid. */
  cell: [number, number];
  /**
   * On a lip (`bevel`): which way it faces in the face's plane, a unit `[du, dv]`. The finish then gives it its step from the light: a lip that faces
   * the light is one step up, the one across from it one step down, any other is not drawn. A lip without it keeps its `shade`.
   */
  out?: [number, number];
}

/** The rectangle of the face to cover, in the face's plane. A pattern returns every cell that touches it, whole. */
export interface PatternRegion {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** What every pattern takes. `size` is one cell, a number for square cells or `[width, height]`. */
export interface PatternOptions {
  /** The size of a cell in world units. Each pattern has its own default. */
  size?: number | [number, number];
  /** Repeat exactly every `[width, height]`: the cell size is adjusted so a whole number of cells fits. Omit to tile forever. */
  tile?: [number, number];
  /** The width of the joints between bodies, as a fraction of a cell. Default 0.12. */
  gap?: number;
  /** The seed of the heights of the rows (`blocks`, `planks`). Faces that share it have rows that meet at the corner. Default: the seed. */
  rows?: number | string;
}

/** Extra options of `planks`. */
export interface PlanksOptions extends PatternOptions {
  /** The chance a board has a knot, 0 to 1. Default 0.25. */
  knots?: number;
}

/** Extra options of `grain`. */
export interface GrainOptions extends PatternOptions {
  /** The strokes in one cell, 1 to 4. Default 2. */
  strokes?: number;
}

/** A pattern: marks for a seed, options and region. Deterministic and addressed by cell. */
export type SurfacePattern<O extends PatternOptions = PatternOptions> = (seed: number | string, options: O, region: PatternRegion) => Mark[];

// ---------------------------------------------------------------------------------------------
// Cell addressing
// ---------------------------------------------------------------------------------------------

/** The seed as one 32-bit word: a number is floored, a string is hashed (FNV-1a). */
function seedWord(seed: number | string): number {
  if (typeof seed === 'number') return Math.floor(seed) >>> 0;
  let h = 2166136261 >>> 0;
  for (let k = 0; k < seed.length; k++) h = Math.imul(h ^ seed.charCodeAt(k), 16777619);
  return h >>> 0;
}

/** The finalizer of MurmurHash3: spreads every input bit over the word. */
function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The 32-bit hash of a seed and a cell. The same three values always give the same word, and it does not depend on
 * which region is being drawn, so it is what a cell seeds its random numbers with.
 */
export function cellHash(seed: number | string, i: number, j: number): number {
  const a = mix((seedWord(seed) ^ Math.imul(i | 0, 0x9e3779b1)) >>> 0);
  return mix((a ^ Math.imul(j | 0, 0x85ebca6b) ^ 0x27d4eb2f) >>> 0);
}

/** The grid of a pattern: the cell size and, when it tiles, how many cells make the tile (0 when it never repeats). */
interface Grid {
  cw: number;
  ch: number;
  nu: number;
  nv: number;
}

/** Reads `size` and `tile`. A staggered pattern needs an even number of rows in a tile (and weave of columns too). */
function gridOf(options: PatternOptions, fallback: [number, number], evenRows: boolean, evenCols = false): Grid {
  const size = options.size ?? fallback;
  let [cw, ch] = typeof size === 'number' ? [size, size] : size;
  if (!(cw > 0) || !(ch > 0)) throw new Error('patterns: size must be greater than 0');
  if (!options.tile) return { cw, ch, nu: 0, nv: 0 };
  const [tw, th] = options.tile;
  if (!(tw > 0) || !(th > 0)) throw new Error('patterns: tile must be greater than 0');
  // A narrow tile takes two smaller cells rather than one wide one: a pier one stone wide has no joints to read.
  let nu = Math.max(1, tw / cw < 2 ? Math.ceil(tw / cw - 0.25) : Math.round(tw / cw));
  let nv = Math.max(1, Math.round(th / ch));
  if (evenCols && nu % 2 === 1) nu++;
  // A single row meets only itself, so it needs no partner: a thin edge keeps one row of whole stones.
  if (evenRows && nv % 2 === 1 && nv > 1) nv++;
  cw = tw / nu;
  ch = th / nv;
  return { cw, ch, nu, nv };
}

/** The cell index inside the tile: the wrapped index is what every random value and every parity comes from. */
function wrap(index: number, count: number): number {
  return count > 0 ? ((index % count) + count) % count : index;
}

/** What a pattern's cell function receives. `i` and `j` place the cell; the wrapped ones (`wi`, `wj`) seed everything else. */
interface Cell {
  i: number;
  j: number;
  wi: number;
  wj: number;
  /** The box of the cell, in world units, with the stagger of its row applied. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  rng: Rng;
}

/** How far a row is shifted against the grid, from 0 up to one cell width, and what it depends on: its wrapped index. */
type RowOffset = (seed: number | string, wj: number, cw: number) => number;

const noOffset: RowOffset = () => 0;
/** Every other row is shifted by half a cell: running bond. */
const halfOffset: RowOffset = (_seed, wj, cw) => (wj % 2 === 1 ? cw / 2 : 0);
/** Each row is shifted by its own amount, chosen from the seed and the row. */
const hashedOffset: RowOffset = (seed, wj, cw) => (cellHash(seed, 0x51ed, wj) / 4294967296) * cw;

/** Runs `make` on every cell that touches the region and returns the marks, row by row. */
function eachCell(seed: number | string, region: PatternRegion, grid: Grid, offset: RowOffset, make: (cell: Cell) => Mark[]): Mark[] {
  const { cw, ch, nu, nv } = grid;
  const marks: Mark[] = [];
  const j0 = Math.floor(region.v0 / ch);
  const j1 = Math.max(j0, Math.ceil(region.v1 / ch) - 1);
  for (let j = j0; j <= j1; j++) {
    const wj = wrap(j, nv);
    const shift = offset(seed, wj, cw);
    const i0 = Math.floor((region.u0 - shift) / cw);
    const i1 = Math.max(i0, Math.ceil((region.u1 - shift) / cw) - 1);
    for (let i = i0; i <= i1; i++) marks.push(...make(cellAt(seed, grid, i, j, i * cw + shift)));
  }
  return marks;
}

/** The cell `i, j` whose nominal box starts at `x0`, with its own random numbers. */
function cellAt(seed: number | string, { cw, ch, nu, nv }: Grid, i: number, j: number, x0: number): Cell {
  const wi = wrap(i, nu);
  const wj = wrap(j, nv);
  return { i, j, wi, wj, x0, y0: j * ch, x1: x0 + cw, y1: (j + 1) * ch, rng: createRng(cellHash(seed, wi, wj)) };
}

/**
 * The same for a pattern whose bodies leave their nominal box, because the lines between them are uneven: the cells around the region
 * are made too, and a cell is returned, whole, when any of its marks reaches the region. A body is at most half a cell larger than its cell each way.
 */
function eachUnevenCell(seed: number | string, region: PatternRegion, grid: Grid, offset: RowOffset, make: (cell: Cell) => Mark[]): Mark[] {
  const { cw, ch, nv } = grid;
  const marks: Mark[] = [];
  for (let j = Math.floor(region.v0 / ch) - 1; j <= Math.ceil(region.v1 / ch); j++) {
    const shift = offset(seed, wrap(j, nv), cw);
    for (let i = Math.floor((region.u0 - shift) / cw) - 1; i <= Math.ceil((region.u1 - shift) / cw); i++) {
      const made = make(cellAt(seed, grid, i, j, i * cw + shift));
      let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const m of made) {
        for (const [u, v] of m.points) {
          u0 = Math.min(u0, u);
          v0 = Math.min(v0, v);
          u1 = Math.max(u1, u);
          v1 = Math.max(v1, v);
        }
      }
      if (u1 > region.u0 && u0 < region.u1 && v1 > region.v0 && v0 < region.v1) marks.push(...made);
    }
  }
  return marks;
}

// Salts: each uneven line of a pattern draws its own number, apart from the cells' own.
const ROW_LINE = 0x2f6b;
const JOINT_LINE = 0x1c39;

/** A number in [-1, 1) for a line of the grid. */
const lineJitter = (seed: number | string, salt: number, a: number, b: number): number => (cellHash(cellHash(seed, salt, 0), a, b) / 4294967296) * 2 - 1;

/**
 * Where the line above row `j` runs: rows are not all the same height. Two rows share the line, so they always meet, and the line at the
 * edge of a tile stays on it. `rows` is the seed of the heights: faces that share it have their rows meet at the corner.
 */
function rowLine(rows: number | string, { ch, nv }: Grid, j: number, amount: number): number {
  const wj = wrap(j, nv);
  return (j + (nv > 0 && wj === 0 ? 0 : amount * lineJitter(rows, ROW_LINE, 0, wj))) * ch;
}

/** Where the joint at the left of cell `i` of a row runs. The two bodies beside it share it; in an unshifted row the joint at the edge of a tile stays there. */
function jointLine(seed: number | string, { cw, nu, nv }: Grid, i: number, j: number, shift: number, amount: number): number {
  const wi = wrap(i, nu);
  return (i + (nu > 0 && wi === 0 && shift === 0 ? 0 : amount * lineJitter(seed, JOINT_LINE, wi, wrap(j, nv)))) * cw + shift;
}

/** One mark of a cell. `out` is which way a lip faces in the face's plane. */
function mark(cell: Cell, shape: Mark['shape'], role: MarkRole, shade: MarkShade, points: Array<[number, number]>, out?: [number, number]): Mark {
  const m: Mark = { shape, points, shade, role, cell: [cell.i, cell.j] };
  if (out) m.out = out;
  return m;
}

type Uv = [number, number];

/** The four corners a body's lips turn to: a finish keeps the one that faces the light, and the one across from it. */
const CORNERS: Uv[] = [[-Math.SQRT1_2, -Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2], [Math.SQRT1_2, Math.SQRT1_2], [-Math.SQRT1_2, Math.SQRT1_2]];

/**
 * The lips of a convex body (its points in order, clockwise with v down): for each corner of the face's plane, a sliver along the edges that turn that way, thickest at
 * the turn and tapering to nothing before the edge ends, as a brush leaves it. `thick` is its width in world units.
 */
function lips(cell: Cell, body: Uv[], thick: number): Mark[] {
  const n = body.length;
  const { rng } = cell;
  const out: Mark[] = [];
  const pull = (a: Uv, b: Uv, t: number): Uv => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (const d of CORNERS) {
    const [f0, f1, swell] = [rng.float(0.05, 0.6), rng.float(0.05, 0.6), rng.float(0.75, 1.3)];
    // The turn: the point furthest that way, or the two ends of the short side (a chip) that faces it.
    let far = 0;
    body.forEach(([u, v], k) => {
      if (u * d[0] + v * d[1] > body[far][0] * d[0] + body[far][1] * d[1]) far = k;
    });
    const reach = (k: number) => (body[far][0] - body[k][0]) * d[0] + (body[far][1] - body[k][1]) * d[1];
    const [prev, next] = [(far - 1 + n) % n, (far + 1) % n];
    const other = reach(prev) < reach(next) ? prev : next;
    const turn = reach(other) < thick * 1.2 ? (other === prev ? [prev, far] : [far, next]) : [far];
    const from = (turn[0] - 1 + n) % n;
    const to = (turn[turn.length - 1] + 1) % n;
    const inner = turn.map(k => [body[k][0] - d[0] * thick * swell, body[k][1] - d[1] * thick * swell] as Uv).reverse();
    out.push(mark(cell, 'poly', 'bevel', 1, [pull(body[from], body[turn[0]], f0), ...turn.map(k => body[k]), pull(body[to], body[turn[turn.length - 1]], f1), ...inner], [d[0], d[1]]));
  }
  return out;
}

/** A four-sided body with uneven corners, some of them chipped off. Clockwise with v down. */
function chippedQuad(rng: Rng, x0: number, y0: number, x1: number, y1: number, wear: number, chip: number, chance: number): Uv[] {
  const [w, h] = [x1 - x0, y1 - y0];
  const j = () => rng.float(0, wear);
  const corners: Uv[] = [[x0 + j(), y0 + j()], [x1 - j(), y0 + j()], [x1 - j(), y1 - j()], [x0 + j(), y1 - j()]];
  return corners.flatMap((p, k) => {
    const [chance1, a, b] = [rng.random(), rng.float(0.5, 1.6), rng.float(0.4, 1)];
    if (chance1 >= chance) return [p];
    const alongU: Uv = [p[0] + Math.min(a * chip, w * 0.3) * (k === 1 || k === 2 ? -1 : 1), p[1]];
    const alongV: Uv = [p[0], p[1] + Math.min(b * chip, h * 0.4) * (k >= 2 ? -1 : 1)];
    return k % 2 === 0 ? [alongV, alongU] : [alongU, alongV];
  });
}

/**
 * Whether a cell lies in a quiet patch, a few cells wide, whose bodies have no lips: a painter details a surface in places and lets it rest in others, and
 * an even spread of highlights is what makes a wall look like wallpaper.
 */
const quiet = (seed: number | string, { wi, wj }: Cell): boolean => cellHash(cellHash(seed, 0x6b1d, 0), Math.floor(wi / 3), Math.floor(wj / 2)) / 4294967296 < 0.3;

/** A shade from a draw of the cell: `light` of the bodies a step lighter. None is a step darker: that is the step of the joints, and it would read as a hole. */
function pickShade(rng: Rng, light: number): MarkShade {
  return rng.random() >= 1 - light ? 1 : 0;
}

/** Whether a stone is a light one (a step up): about `share` of them, and never two side by side or one on the other, which would read as a patch. */
function lightStone(seed: number | string, { nu, nv }: Grid, i: number, j: number, share: number): MarkShade {
  const salted = cellHash(seed, 0x1e57, 0);
  const draw = (a: number, b: number) => cellHash(salted, wrap(a, nu), wrap(b, nv)) / 4294967296;
  const own = draw(i, j);
  return own < share && [draw(i - 1, j), draw(i + 1, j), draw(i, j - 1), draw(i, j + 1), draw(i - 1, j - 1), draw(i + 1, j - 1), draw(i - 1, j + 1), draw(i + 1, j + 1)].every(other => own <= other) ? 1 : 0;
}

/** The joint width of the options, clamped so a body always keeps most of its cell. */
function gapOf(options: PatternOptions): number {
  return Math.min(0.4, Math.max(0.02, options.gap ?? 0.12));
}

// ---------------------------------------------------------------------------------------------
// The six patterns
// ---------------------------------------------------------------------------------------------

/**
 * Cobblestones: each stone is what lies nearer to its own center than to its neighbours', less half a joint, so the stones fit each other, with
 * uneven sizes and three to seven sides, and no row or column shows. Default cell 0.25.
 */
export function cobble(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.25, 0.25], true);
  const { cw, ch, nu, nv } = grid;
  const unit = Math.min(cw, ch);
  const joint = gapOf(options) * unit;
  const center = (i: number, j: number) => {
    const wj = wrap(j, nv);
    const rng = createRng(cellHash(cellHash(seed, 0x33a7, 0), wrap(i, nu), wj));
    const stagger = wj % 2 === 1 ? 0.75 : 0.25;
    return { u: (i + stagger + rng.float(-0.24, 0.24)) * cw, v: (j + 0.5 + rng.float(-0.24, 0.24)) * ch, weight: rng.float(-0.11, 0.11) * unit * unit };
  };
  return eachUnevenCell(seed, region, grid, noOffset, cell => {
    const { i, j } = cell;
    const c = center(i, j);
    let stone: Uv[] = [[c.u - cw, c.v - ch], [c.u + cw, c.v - ch], [c.u + cw, c.v + ch], [c.u - cw, c.v + ch]];
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        if (di === 0 && dj === 0) continue;
        const o = center(i + di, j + dj);
        const [nx, ny] = [o.u - c.u, o.v - c.v];
        const d = Math.hypot(nx, ny) || 1;
        // The side between two stones: nearer the smaller one, and half a joint in from it.
        const reach = d / 2 + (c.weight - o.weight) / (2 * d) - joint / 2;
        stone = cutBy(stone, nx / d, ny / d, c.u * (nx / d) + c.v * (ny / d) + reach);
      }
    }
    stone = fewerPoints(stone, 7);
    if (stone.length < 3) return [];
    return [mark(cell, 'poly', 'body', lightStone(seed, grid, i, j, 0.3), stone), ...(quiet(seed, cell) ? [] : lips(cell, stone, 0.13 * unit))];
  });
}

/** The part of a convex polygon on the near side of the line `u * nx + v * ny = c`. */
function cutBy(points: Uv[], nx: number, ny: number, c: number): Uv[] {
  const out: Uv[] = [];
  points.forEach((p, k) => {
    const q = points[(k + 1) % points.length];
    const [a, b] = [p[0] * nx + p[1] * ny - c, q[0] * nx + q[1] * ny - c];
    if (a <= 0) out.push(p);
    if (a < 0 !== b < 0 && a !== b) out.push([p[0] + ((q[0] - p[0]) * a) / (a - b), p[1] + ((q[1] - p[1]) * a) / (a - b)]);
  });
  return out;
}

/** A convex polygon with its least corners taken off until it has at most `most` points: it stays inside the first one. */
function fewerPoints(points: Uv[], most: number): Uv[] {
  const out = points.slice();
  while (out.length > most) {
    let least = 0;
    let size = Infinity;
    out.forEach((p, k) => {
      const [a, b] = [out[(k - 1 + out.length) % out.length], out[(k + 1) % out.length]];
      const area = Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (b[0] - a[0]) * (p[1] - a[1]));
      if (area < size) [least, size] = [k, area];
    });
    out.splice(least, 1);
  }
  return out;
}

/**
 * Roof tiles: rows of tiles, each row shifted by half a tile. What is drawn of a tile is what the row above leaves in sight: it shows in the notch between the two
 * tiles over it and starts again below their ends, and the joint that stays bare in between is the shadow they cast on it. Its own end is rounded and uneven,
 * with a lip a step apart from it (`bevel`: lighter, or the face's own step under a light tile). Default cell 0.3 by 0.2.
 */
export function shingle(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.3, 0.2], true);
  const gap = gapOf(options);
  return eachUnevenCell(seed, region, grid, halfOffset, cell => {
    const { rng, i, j, x0, y0, y1 } = cell;
    const { cw, ch } = grid;
    const shift = x0 - i * cw;
    const side = (gap / 4) * ch;
    const xa = jointLine(seed, grid, i, j, shift, 0.12) + side;
    const xb = jointLine(seed, grid, i + 1, j, shift, 0.12) - side;
    const w = xb - xa;
    // The end of the tile: nearly level, its corners cut back by uneven amounts, never past the line the next row counts on.
    const [ya, yb] = [y1 - rng.float(0, 0.15) * ch, y1 - rng.float(0, 0.15) * ch];
    const [ra, rb] = [rng.float(0.2, 0.32) * w, rng.float(0.2, 0.32) * w];
    const [ha, hb] = [rng.float(0.24, 0.38) * ch, rng.float(0.24, 0.38) * ch];
    const single = grid.nv === 1;
    const shade = pickShade(rng, single ? 0 : 0.14);
    const end: Uv[] = [[xb, yb - hb], [xb - rb, yb], [xa + ra, ya], [xa, ya - ha]];
    // The notch of the row above, over the middle of this tile.
    const notch = jointLine(seed, grid, shift === 0 ? i : i + 1, j - 1, shift === 0 ? cw / 2 : 0, 0.12);
    const shadow = y0 + rng.float(0.11, 0.17) * ch;
    const open: Uv[] = single ? [[xa, y0], [xb, y0]] : [[xa, shadow], [Math.max(xa, notch - 0.17 * cw), shadow], [notch, y0 - 0.17 * ch], [Math.min(xb, notch + 0.17 * cw), shadow], [xb, shadow]];
    const lip = 0.13 * ch;
    return [
      mark(cell, 'poly', 'body', shade, [...open, ...end]),
      mark(cell, 'poly', 'bevel', shade > 0 ? 0 : 1, [...end, [xa + ra, ya - lip], [xb - rb, yb - lip]]),
    ];
  });
}

/**
 * Boards laid along u: rows of uneven height, each shifted by its own amount so the butt joints do not line up, a stroke or two of grain, and a
 * knot now and then. Default cell 1 by 0.25.
 */
export function planks(seed: number | string, options: PlanksOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [1, 0.25], false);
  const gap = gapOf(options);
  const rows = options.rows ?? seed;
  const knots = Math.min(1, Math.max(0, options.knots ?? 0.25));
  return eachUnevenCell(seed, region, grid, hashedOffset, cell => {
    const { rng, i, j, x0 } = cell;
    const { cw, ch } = grid;
    const shift = x0 - i * cw;
    const half = (gap / 2) * ch * 0.8;
    const xa = jointLine(seed, grid, i, j, shift, 0.18) + half;
    const xb = jointLine(seed, grid, i + 1, j, shift, 0.18) - half;
    const ya = rowLine(rows, grid, j, 0.14) + half;
    const yb = rowLine(rows, grid, j + 1, 0.14) - half;
    const [w, h] = [xb - xa, yb - ya];
    const board = chippedQuad(rng, xa, ya, xb, yb, 0.05 * h, 0.16 * h, 0.2);
    const out = [mark(cell, 'poly', 'body', pickShade(rng, 0.25), board), ...lips(cell, board, 0.1 * h)];
    const y = ya + rng.float(0.3, 0.45) * h;
    const from = rng.float(0.05, 0.3);
    out.push(mark(cell, 'line', 'joint', -1, [[xa + from * w, y], [xa + (from + 0.25) * w, y + rng.float(-0.08, 0.08) * h], [xa + (from + rng.float(0.4, 0.6)) * w, y]]));
    const knot = rng.random() < knots;
    const kr = rng.float(0.13, 0.2) * h;
    const kx = xa + rng.float(0.2, 0.8) * w;
    const ky = ya + rng.float(0.6, 0.72) * h;
    if (knot) out.push(mark(cell, 'poly', 'body', -1, [[kx - kr * 1.8, ky], [kx - kr * 0.8, ky - kr], [kx + kr * 0.8, ky - kr], [kx + kr * 1.8, ky], [kx + kr * 0.8, ky + kr], [kx - kr * 0.8, ky + kr]]));
    return out;
  });
}

/**
 * Cut stone in courses: courses of uneven height, every other one shifted by half a block, with blocks of uneven width whose corners are worn and
 * chipped. A block now and then is a pair of small ones, side by side or one on the other, and a few are cracked. The joints are what the blocks leave bare.
 * Default cell 0.5 by 0.25.
 */
export function blocks(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.5, 0.25], false);
  const rows = options.rows ?? seed;
  const half = (gapOf(options) * Math.min(grid.cw, grid.ch)) / 2;
  return eachUnevenCell(seed, region, grid, halfOffset, cell => {
    const { rng, i, j, x0 } = cell;
    const { cw, ch } = grid;
    const shift = x0 - i * cw;
    const xa = jointLine(seed, grid, i, j, shift, 0.17);
    const xb = jointLine(seed, grid, i + 1, j, shift, 0.17);
    const ya = rowLine(rows, grid, j, 0.19);
    const yb = rowLine(rows, grid, j + 1, 0.19);
    const kind = rng.random();
    const at = rng.random() < 0.5 ? rng.float(0.26, 0.34) : rng.float(0.66, 0.74);
    const level = rng.float(0.42, 0.58);
    const boxes = kind < 0.2
      ? [[xa, ya, xa + at * (xb - xa), yb], [xa + at * (xb - xa), ya, xb, yb]]
      // One on the other only in a tall course: in a low one the halves are slivers and their lips read as scratches.
      : kind < 0.4 && yb - ya > 1.1 * ch
        ? [[xa, ya, xb, ya + level * (yb - ya)], [xa, ya + level * (yb - ya), xb, yb]]
        : [[xa, ya, xb, yb]];
    const out: Mark[] = [];
    for (const [k, [l, t, r, b]] of boxes.entries()) {
      const stone = chippedQuad(rng, l + half, t + half, r - half, b - half, 0.07 * ch, 0.17 * ch, 0.45);
      out.push(mark(cell, 'poly', 'body', k === 0 ? lightStone(seed, grid, i, j, 0.28) : 0, stone), ...(quiet(seed, cell) ? [] : lips(cell, stone, 0.12 * ch)));
    }
    const cracked = rng.random() < 0.16;
    const cu = rng.float(0.3, 0.7);
    const [lean, turn] = [rng.float(-0.12, 0.12) * cw, rng.float(-0.12, 0.12) * cw];
    if (cracked && boxes.length === 1) {
      const u = xa + cu * (xb - xa);
      const top = ya + half;
      out.push(mark(cell, 'line', 'joint', -1, [[u, top], [u + lean, top + 0.28 * (yb - ya)], [u + lean + turn, top + 0.55 * (yb - ya)]]));
    }
    return out;
  });
}

/**
 * Cloth: each cell is a crossing of a thread along u and a thread along v. The crossings alternate, so each thread goes over one and under the next: the one on
 * top is a body with rounded ends and a crease along it (`joint`), and the joint around it is where the one beneath goes under. A tile has an even
 * number of cells each way. Default cell 0.24, a coarse weave: a finer one is under the size a sprite can show.
 */
export function weave(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.24, 0.24], true, true);
  const gap = gapOf(options);
  return eachCell(seed, region, grid, noOffset, cell => {
    const { rng, wi, wj, x0, y0, x1, y1 } = cell;
    const [w, h] = [x1 - x0, y1 - y0];
    const alongU = (wi + wj) % 2 === 0;
    // A thread in its own terms: `s` along it, `t` across, both 0 to 1.
    const at = (s: number, t: number): Uv => (alongU ? [x0 + s * w, y0 + t * h] : [x0 + (1 - t) * w, y0 + s * h]);
    const side = () => rng.float(0.8, 1.3) * gap;
    const [t0, t1] = [side(), 1 - side()];
    const round = () => rng.float(0.1, 0.2);
    const [r0, r1] = [round(), round()];
    const thread: Uv[] = [at(0, t0 + 0.09), at(r0, t0), at(1 - r1, t0), at(1, t0 + 0.09), at(1, t1 - 0.09), at(1 - r0, t1), at(r1, t1), at(0, t1 - 0.09)];
    const t = rng.float(0.6, 0.7);
    return [
      mark(cell, 'poly', 'body', pickShade(rng, 0.14), thread),
      mark(cell, 'line', 'joint', -1, [at(rng.float(0.02, 0.2), t), at(0.5, t + rng.float(-0.03, 0.03)), at(rng.float(0.75, 0.98), t)]),
    ];
  });
}

/**
 * Grain: short strokes along u, like the lines of wood or brushed metal. Each cell has up to `strokes` of them, mostly
 * a step darker, a few lighter. Default cell 0.5 by 0.1.
 */
export function grain(seed: number | string, options: GrainOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.5, 0.1], false);
  const count = Math.min(4, Math.max(1, Math.round(options.strokes ?? 2)));
  return eachCell(seed, region, grid, hashedOffset, cell => {
    const { rng, x0, y0, x1, y1 } = cell;
    const w = x1 - x0;
    const h = y1 - y0;
    const out: Mark[] = [];
    for (let k = 0; k < count; k++) {
      const length = rng.float(0.35, 0.95) * w;
      const start = x0 + rng.float(0, 1) * (w - length);
      const y = y0 + rng.float(0.1, 0.9) * h;
      const bend = rng.float(-0.12, 0.12) * h;
      const shade: MarkShade = rng.random() < 0.7 ? -1 : 1;
      out.push(mark(cell, 'line', 'body', shade, [[start, y], [start + length / 2, y + bend], [start + length, y]]));
    }
    return out;
  });
}

// ---------------------------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------------------------

const registry = new Map<string, SurfacePattern<never>>();

/**
 * Registers a surface pattern under a name, so a material of the lock can name it. The built-in six are registered.
 * A name that is taken by another function throws; registering the same function again is silent, so a module that is
 * reloaded can run its definitions twice.
 */
export function defineSurfacePattern<O extends PatternOptions>(name: string, pattern: SurfacePattern<O>): SurfacePattern<O> {
  if (typeof name !== 'string' || name.trim() === '') throw new Error('defineSurfacePattern: the name must be a non-empty string');
  if (typeof pattern !== 'function') throw new Error(`defineSurfacePattern: "${name}" needs a function (seed, options, region) that returns marks`);
  const taken = registry.get(name);
  if (taken && taken !== (pattern as SurfacePattern<never>)) {
    throw new Error(`defineSurfacePattern: "${name}" is already a surface pattern. Pick another name (registered: ${listSurfacePatterns().join(', ')}).`);
  }
  registry.set(name, pattern as SurfacePattern<never>);
  return pattern;
}

/** The names of the registered surface patterns, in the order they were defined. */
export function listSurfacePatterns(): string[] {
  return [...registry.keys()];
}

/** The pattern registered under a name. Throws, naming the registered ones, when there is none. */
export function surfacePattern(name: string): SurfacePattern<PatternOptions> {
  const found = registry.get(name);
  if (!found) throw new Error(`surfacePattern: unknown pattern "${name}". Registered: ${listSurfacePatterns().join(', ')}.`);
  return found as unknown as SurfacePattern<PatternOptions>;
}

defineSurfacePattern('cobble', cobble);
defineSurfacePattern('shingle', shingle);
defineSurfacePattern('planks', planks);
defineSurfacePattern('blocks', blocks);
defineSurfacePattern('weave', weave);
defineSurfacePattern('grain', grain);
