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

/** One drawn piece of a surface: a closed polygon (3 to 6 points) or an open line (2 to 3 points), in world units. */
export interface Mark {
  shape: 'poly' | 'line';
  points: Array<[number, number]>;
  shade: MarkShade;
  role: MarkRole;
  /** The cell the mark belongs to. Rows that are staggered shift their cells, so a cell is not always aligned to the grid. */
  cell: [number, number];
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
  let nu = Math.max(1, Math.round(tw / cw));
  let nv = Math.max(1, Math.round(th / ch));
  if (evenCols && nu % 2 === 1) nu++;
  if (evenRows && nv % 2 === 1) nv++;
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
    for (let i = i0; i <= i1; i++) {
      const wi = wrap(i, nu);
      const x0 = i * cw + shift;
      const y0 = j * ch;
      marks.push(...make({ i, j, wi, wj, x0, y0, x1: x0 + cw, y1: y0 + ch, rng: createRng(cellHash(seed, wi, wj)) }));
    }
  }
  return marks;
}

/** One mark of a cell. */
function mark(cell: Cell, shape: Mark['shape'], role: MarkRole, shade: MarkShade, points: Array<[number, number]>): Mark {
  return { shape, points, shade, role, cell: [cell.i, cell.j] };
}

/** A shade from a draw of the cell: `dark` of the cells a step darker, `light` of them a step lighter. */
function pickShade(rng: Rng, dark: number, light: number): MarkShade {
  const r = rng.random();
  return r < dark ? -1 : r >= 1 - light ? 1 : 0;
}

/** The joint width of the options, clamped so a body always keeps most of its cell. */
function gapOf(options: PatternOptions): number {
  return Math.min(0.4, Math.max(0.02, options.gap ?? 0.12));
}

// ---------------------------------------------------------------------------------------------
// The six patterns
// ---------------------------------------------------------------------------------------------

/**
 * Cobblestones: one stone per cell, a six-sided polygon with a jittered center, corners and turn, and mortar in the gap
 * around it. Stones lit on the upper left get a `bevel` line. Default cell 0.25.
 */
export function cobble(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.25, 0.25], false);
  const gap = gapOf(options);
  return eachCell(seed, region, grid, noOffset, cell => {
    const { rng, x0, y0, x1, y1 } = cell;
    const w = x1 - x0;
    const h = y1 - y0;
    const jitter = 0.06;
    const cx = x0 + w / 2 + rng.float(-jitter, jitter) * w;
    const cy = y0 + h / 2 + rng.float(-jitter, jitter) * h;
    const rx = (0.5 - gap / 2 - jitter) * w;
    const ry = (0.5 - gap / 2 - jitter) * h;
    const turn = rng.float(-10, 10);
    const ring: Array<[number, number]> = [];
    for (let k = 0; k < 6; k++) {
      const a = ((turn + k * 60) * Math.PI) / 180;
      ring.push([cx + Math.cos(a) * rx * rng.float(0.88, 1), cy + Math.sin(a) * ry * rng.float(0.88, 1)]);
    }
    const shade = pickShade(rng, 0.22, 0.2);
    const lit = rng.random() < 0.7;
    const out = [mark(cell, 'poly', 'body', shade, ring)];
    if (shade >= 0 && lit) out.push(mark(cell, 'line', 'bevel', 1, [ring[3], ring[4], ring[5]]));
    return out;
  });
}

/**
 * Roof tiles: rows of tiles with their rows shifted by half a tile, each with a rounded lower end and a lit lower lip
 * (`bevel`, one step lighter), and a joint line between neighbours. Default cell 0.3 by 0.2.
 */
export function shingle(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.3, 0.2], true);
  const gap = gapOf(options);
  return eachCell(seed, region, grid, halfOffset, cell => {
    const { rng, x0, y0, x1, y1 } = cell;
    const w = x1 - x0;
    const h = y1 - y0;
    const xa = x0 + (gap / 2) * w;
    const xb = x1 - (gap / 2) * w;
    const lip = 0.22 * h;
    const yl = y1 - lip;
    const r = 0.18 * w;
    const shade = pickShade(rng, 0.25, 0.25);
    return [
      mark(cell, 'poly', 'body', shade, [[xa, y0], [xb, y0], [xb, yl - r], [xb - r, yl], [xa + r, yl], [xa, yl - r]]),
      mark(cell, 'poly', 'bevel', 1, [[xa + r * 0.5, yl], [xb - r * 0.5, yl], [xb - r, y1], [xa + r, y1]]),
      mark(cell, 'line', 'joint', -1, [[x0, y0], [x0, yl]]),
    ];
  });
}

/**
 * Boards laid along u: one board per cell, rows shifted by their own amount so the butt joints do not line up, a seam
 * line under each board, and a knot now and then. Default cell 1 by 0.25.
 */
export function planks(seed: number | string, options: PlanksOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [1, 0.25], false);
  const gap = gapOf(options);
  const knots = Math.min(1, Math.max(0, options.knots ?? 0.25));
  return eachCell(seed, region, grid, hashedOffset, cell => {
    const { rng, x0, y0, x1, y1 } = cell;
    const w = x1 - x0;
    const h = y1 - y0;
    const shade = pickShade(rng, 0.25, 0.2);
    const xa = x0 + 0.01 * w;
    const xb = x1 - (gap / 2) * 0.5 * w;
    const yb = y1 - (gap / 2) * h;
    const out = [
      mark(cell, 'poly', 'body', shade, [[xa, y0], [xb, y0], [xb, yb], [xa, yb]]),
      mark(cell, 'line', 'joint', -1, [[x0, yb], [x1, yb]]),
      mark(cell, 'line', 'joint', -1, [[xb, y0], [xb, yb]]),
    ];
    const knot = rng.random() < knots;
    const kr = rng.float(0.18, 0.3) * h;
    const margin = Math.min(w / 2, kr * 1.6);
    const kx = x0 + margin + rng.random() * (w - 2 * margin);
    if (knot) {
      const ky = y0 + h / 2;
      out.push(mark(cell, 'poly', 'body', -1, [[kx - kr * 1.6, ky], [kx - kr * 0.8, ky - kr], [kx + kr * 0.8, ky - kr], [kx + kr * 1.6, ky], [kx + kr * 0.8, ky + kr], [kx - kr * 0.8, ky + kr]]));
    }
    return out;
  });
}

/**
 * Cut stone in courses: rows of blocks, each row shifted by its own amount. A block now and then is split in two. The
 * upper edge of a block gets a lit `bevel`. Default cell 0.5 by 0.25.
 */
export function blocks(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.5, 0.25], false);
  const gap = gapOf(options);
  return eachCell(seed, region, grid, hashedOffset, cell => {
    const { rng, x0, y0, x1, y1 } = cell;
    const w = x1 - x0;
    const h = y1 - y0;
    const split = rng.random() < 0.25;
    const halves = split ? 2 : 1;
    const out: Mark[] = [];
    for (let k = 0; k < halves; k++) {
      const left = x0 + (k * w) / halves;
      const right = x0 + ((k + 1) * w) / halves;
      const xa = left + (gap / 2) * w * 0.5;
      const xb = right - (gap / 2) * w * 0.5;
      const ya = y0 + (gap / 2) * h;
      const yb = y1 - (gap / 2) * h;
      const shade = pickShade(rng, 0.2, 0.2);
      out.push(mark(cell, 'poly', 'body', shade, [[xa, ya], [xb, ya], [xb, yb], [xa, yb]]));
      out.push(mark(cell, 'poly', 'bevel', 1, [[xa, ya], [xb, ya], [xb - 0.04 * w, ya + 0.18 * h], [xa + 0.04 * w, ya + 0.18 * h]]));
    }
    return out;
  });
}

/**
 * Cloth: each cell is a crossing of a thread along u and a thread along v. The crossings alternate, so each thread goes
 * over one and under the next. The thread that goes under shows as a `joint` step darker, the one on top as a body.
 * A tile has an even number of cells each way. Default cell 0.1.
 */
export function weave(seed: number | string, options: PatternOptions, region: PatternRegion): Mark[] {
  const grid = gridOf(options, [0.1, 0.1], true, true);
  const gap = gapOf(options);
  return eachCell(seed, region, grid, noOffset, cell => {
    const { rng, wi, wj, x0, y0, x1, y1 } = cell;
    const w = x1 - x0;
    const h = y1 - y0;
    const m = (gap / 2) * Math.min(w, h);
    const alongU = (wi + wj) % 2 === 0;
    // The thread that is on top runs the length of the cell; the one beneath shows only at the cell's ends.
    const over: Array<[number, number]> = alongU
      ? [[x0, y0 + m], [x1, y0 + m], [x1, y1 - m], [x0, y1 - m]]
      : [[x0 + m, y0], [x1 - m, y0], [x1 - m, y1], [x0 + m, y1]];
    const under: Array<[number, number]> = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    return [
      mark(cell, 'poly', 'joint', -1, under),
      mark(cell, 'poly', 'body', pickShade(rng, 0, 0.35), over),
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
