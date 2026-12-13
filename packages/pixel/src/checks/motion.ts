/**
 * What the motion checks read of a sheet (AN-01, AN-02, AN-03): the clips and still states its atlas names, the cells each covers in each
 * direction, and the two things a check measures between cells: how many pixels differ, and where the drawn part sits. The atlas has been read
 * through the schema already; it is read here defensively all the same, because a check also judges an atlas that another tool wrote by hand.
 *
 * A clip is read from `meta.animations` (the cells it plays, a hold being the same index written again) and `meta.data.clips` (whether it
 * loops, and the two states a transition joins); the declared offsets are `meta.data.offsets` by clip name; the still states are
 * the names of `meta.data.states`, each one cell in `meta.animations`. A sheet with no `data.clips` has no clip, and these checks say nothing of it.
 */

import type { CheckCell, CheckInput } from '@diorama/core/checks';
import { dataOf } from './tiles.js';
import { CLEAR, gridOf, type CellGrid } from './grid.js';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/** A clip of a sheet, as the atlas states it. */
export interface ClipView {
  name: string;
  /** The columns of the strip it plays, in order, with the cells a hold repeats counted once: one entry for each frame of the clip. */
  columns: number[];
  loop: boolean;
  /** A transition: the states it joins. */
  from?: string;
  to?: string;
  /** The declared shift of each frame, when the clip declares them for all of its frames. */
  offsets?: Array<{ x: number; y: number }>;
}

/** The clips of an atlas: each name of `data.clips` that `meta.animations` plays. */
export function clipsOf(atlas: unknown): ClipView[] {
  const data = dataOf(atlas);
  const meta = isRecord(atlas) && isRecord(atlas.meta) ? atlas.meta : undefined;
  const animations = meta && isRecord(meta.animations) ? meta.animations : undefined;
  const declared = data && isRecord(data.clips) ? data.clips : undefined;
  if (!animations || !declared) return [];
  const offsets = isRecord(data?.offsets) ? data.offsets : {};
  const out: ClipView[] = [];
  for (const [name, clip] of Object.entries(declared)) {
    const played = animations[name];
    if (!isRecord(clip) || !Array.isArray(played)) continue;
    const columns: number[] = [];
    for (const column of played) if (isWhole(column) && column >= 0 && columns[columns.length - 1] !== column) columns.push(column);
    const shifts = offsets[name];
    const usable = Array.isArray(shifts) && shifts.length === columns.length && shifts.every((shift) => isRecord(shift) && isWhole(shift.x) && isWhole(shift.y));
    out.push({
      name,
      columns,
      loop: clip.loop === true,
      ...(typeof clip.from === 'string' ? { from: clip.from } : {}),
      ...(typeof clip.to === 'string' ? { to: clip.to } : {}),
      ...(usable ? { offsets: (shifts as Array<{ x: number; y: number }>).map((shift) => ({ x: shift.x, y: shift.y })) } : {}),
    });
  }
  return out;
}

/** The column of a still state: the one cell `meta.animations` gives its name, or null when there is none. */
export function stillOf(atlas: unknown, state: string): number | null {
  const meta = isRecord(atlas) && isRecord(atlas.meta) ? atlas.meta : undefined;
  const animations = meta && isRecord(meta.animations) ? meta.animations : undefined;
  const played = animations?.[state];
  return Array.isArray(played) && played.length === 1 && isWhole(played[0]) ? played[0] : null;
}

/** The strip of a sheet: how many columns it has and how many rows (directions), read from its cells. */
export function stripOf(cells: readonly CheckCell[]): { columns: number; rows: number } {
  if (cells.length === 0) return { columns: 0, rows: 0 };
  const columns = Math.max(...cells.map((cell) => cell.frame)) + 1;
  return { columns, rows: Math.ceil(cells.length / columns) };
}

/** The cell at a column of a row, or undefined when the sheet has none there. */
export function cellOf(cells: readonly CheckCell[], columns: number, row: number, column: number): CheckCell | undefined {
  return cells.find((cell) => cell.index === row * columns + column && cell.frame === column);
}

/** The grid of the cell at a column of a row, or null when there is none. */
export function gridAt(input: CheckInput, columns: number, row: number, column: number): CellGrid | null {
  const cell = cellOf(input.cells, columns, row, column);
  return cell ? gridOf(input, cell) : null;
}

/** How many pixels two cells differ in (a pixel differs when one is clear and the other is not, or the colors differ), and the first of them in reading order. */
export function difference(a: CellGrid, b: CellGrid): { count: number; x: number; y: number } {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  let count = 0;
  let first: { x: number; y: number } | null = null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ka = x < a.width && y < a.height ? a.key[y * a.width + x] : CLEAR;
      const kb = x < b.width && y < b.height ? b.key[y * b.width + x] : CLEAR;
      if (ka === kb) continue;
      count++;
      first ??= { x, y };
    }
  }
  return { count, x: first?.x ?? 0, y: first?.y ?? 0 };
}

/** The box that holds every drawn pixel of a cell, or null for an empty cell. */
export function boundsOf(grid: CellGrid): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (grid.key[y * grid.width + x] === CLEAR) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
