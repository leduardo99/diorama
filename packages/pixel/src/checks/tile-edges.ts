/**
 * TL-04, tiles that meet must share their edge (CHK-02): where a tile set is read by the cells around a cell, the tile of one cell sits
 * beside the tile of the next, and the two columns (or rows) of pixels that face each other must be the same material, or the join shows.
 *
 * The check tries every way two tiles can really sit side by side. It takes each arrangement of the cells around a pair of neighbouring
 * cells (a window 4 cells wide and 3 high for a pair side by side, 3 wide and 4 high for a pair one above the other, with the pair itself
 * set), reads the mask of each cell of the pair from it, looks both tiles up in the table of the atlas, and compares the east column of
 * the left tile with the west column of the right one (the south row of the upper with the north row of the lower), pixel by pixel. Two
 * clear pixels agree, and two drawn pixels agree when they are of one color or of two steps of one ramp of the style lock (a dither or a
 * speck of the next shade does not repeat in the neighbouring column, and is not a seam); a drawn pixel against a clear one, or against a
 * color of another ramp, is a step in the join. A blob set is read with its eight neighbours, so only arrangements that can occur are
 * tried: the diagonal neighbours of one cell of the pair are the edge neighbours of the other. An edges set reads four bits, so every
 * arrangement of them is tried.
 *
 * It raises one finding for each tile that has a join that does not match, on the tile on the left or above, at the first pixel of the
 * facing edge that differs in the first such join, with the number of mismatching joins as the measured value. Its hint names the other
 * tile, by frame and mask, and the edge.
 */

import type { Check, CheckInput, CheckCell, Finding } from '@diorama/core/checks';
import { BLOB_BITS, EDGE_BITS } from '../autotile.js';
import { CLEAR, gridOf, keyAt, lockViewOf, type CellGrid } from './grid.js';
import { THRESHOLDS } from './thresholds.js';
import { tileTableOf, type Connect } from './tiles.js';

/** A join between two tiles that disagree: the tile before (left or above), the tile after, the edge of the first, and the first pixel of that edge that differs. */
export interface EdgeMismatch {
  first: number;
  second: number;
  firstMask: number;
  secondMask: number;
  edge: 'east' | 'south';
  /** The position along the facing edge, in art pixels (a row for the east edge, a column for the south edge). */
  at: number;
}

/** The masks of the two cells of a pair, for each arrangement of the cells around them. `across` is 0 for a pair side by side and 1 for one above the other. */
function pairs(connect: Connect, across: 0 | 1): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  // The window: 4 by 3 cells for a pair side by side (the pair at columns 1 and 2, row 1), transposed for a pair one above the other.
  const [cols, rows] = across === 0 ? [4, 3] : [3, 4];
  const [ax, ay, bx, by] = across === 0 ? [1, 1, 2, 1] : [1, 1, 1, 2];
  const cells: Array<[number, number]> = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!((x === ax && y === ay) || (x === bx && y === by))) cells.push([x, y]);
  for (let bits = 0; bits < 1 << cells.length; bits++) {
    const set = new Set<string>([`${ax},${ay}`, `${bx},${by}`]);
    cells.forEach(([x, y], i) => bits & (1 << i) && set.add(`${x},${y}`));
    const at = (x: number, y: number) => set.has(`${x},${y}`);
    const maskOf = (x: number, y: number): number =>
      connect === 'blob'
        ? (at(x, y - 1) ? BLOB_BITS.N : 0) | (at(x + 1, y - 1) ? BLOB_BITS.NE : 0) | (at(x + 1, y) ? BLOB_BITS.E : 0) | (at(x + 1, y + 1) ? BLOB_BITS.SE : 0) |
          (at(x, y + 1) ? BLOB_BITS.S : 0) | (at(x - 1, y + 1) ? BLOB_BITS.SW : 0) | (at(x - 1, y) ? BLOB_BITS.W : 0) | (at(x - 1, y - 1) ? BLOB_BITS.NW : 0)
        : (at(x, y - 1) ? EDGE_BITS.N : 0) | (at(x + 1, y) ? EDGE_BITS.E : 0) | (at(x, y + 1) ? EDGE_BITS.S : 0) | (at(x - 1, y) ? EDGE_BITS.W : 0);
    found.push([maskOf(ax, ay), maskOf(bx, by)]);
  }
  return found;
}

/** The arrangements of both directions as distinct pairs of masks, in a stable order. */
const ARRANGEMENTS = new Map<Connect, { across: Array<[number, number]>; down: Array<[number, number]> }>();

function arrangements(connect: Connect): { across: Array<[number, number]>; down: Array<[number, number]> } {
  let found = ARRANGEMENTS.get(connect);
  if (!found) {
    const distinct = (list: Array<[number, number]>) => [...new Map(list.map((pair) => [pair.join(','), pair] as const)).values()].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    found = { across: distinct(pairs(connect, 0)), down: distinct(pairs(connect, 1)) };
    ARRANGEMENTS.set(connect, found);
  }
  return found;
}

/** The first position along two facing edges where the pixels are not the same material, or -1. `edgeA` and `edgeB` read the color key at a position of each side. */
function firstDifference(length: number, edgeA: (i: number) => number, edgeB: (i: number) => number, same: (a: number, b: number) => boolean): number {
  for (let i = 0; i < length; i++) if (!same(edgeA(i), edgeB(i))) return i;
  return -1;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Which pixels are the same material: two clear pixels, two drawn pixels of one color, or two drawn pixels whose tokens are steps of the same
 * ramp of the lock (a dither between two steps, a speck of the next shade). A drawn pixel against a clear one, or against a color of
 * another ramp, is not. A color that is on no ramp is a material of its own.
 */
export function sameMaterial(lock: unknown): (a: number, b: number) => boolean {
  const view = lockViewOf(lock);
  const palette = isRecord(lock) && isRecord(lock.palette) ? lock.palette : {};
  const ramps = isRecord(palette.ramps) ? palette.ramps : {};
  const rampOf = new Map<number, string>();
  for (const [name, tokens] of Object.entries(ramps)) {
    if (!Array.isArray(tokens)) continue;
    for (const token of tokens) {
      const key = typeof token === 'string' ? view.tokens.get(token) : undefined;
      if (key !== undefined && !rampOf.has(key)) rampOf.set(key, name);
    }
  }
  return (a, b) => {
    if (a === b) return true;
    if (a === CLEAR || b === CLEAR) return false;
    const ra = rampOf.get(a);
    return ra !== undefined && ra === rampOf.get(b);
  };
}

/** The joins that do not match among the tiles of a set, by the first tile of each join, in the order the pairs of masks are tried. */
export function mismatchesOf(connect: Connect, frames: Map<number, number>, gridOfFrame: (frame: number) => CellGrid | undefined, same: (a: number, b: number) => boolean): EdgeMismatch[] {
  const found: EdgeMismatch[] = [];
  const seen = new Set<string>();
  const arrangement = arrangements(connect);
  for (const edge of ['east', 'south'] as const) {
    for (const [maskA, maskB] of edge === 'east' ? arrangement.across : arrangement.down) {
      const frameA = frames.get(maskA);
      const frameB = frames.get(maskB);
      if (frameA === undefined || frameB === undefined) continue;
      const key = `${edge}:${frameA}:${frameB}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = gridOfFrame(frameA);
      const b = gridOfFrame(frameB);
      if (!a || !b) continue;
      const length = edge === 'east' ? Math.min(a.height, b.height) : Math.min(a.width, b.width);
      if ((edge === 'east' ? a.height !== b.height : a.width !== b.width) || length === 0) continue;
      const at =
        edge === 'east'
          ? firstDifference(length, (y) => keyAt(a, a.width - 1, y), (y) => keyAt(b, 0, y), same)
          : firstDifference(length, (x) => keyAt(a, x, a.height - 1), (x) => keyAt(b, x, 0), same);
      if (at >= 0) found.push({ first: frameA, second: frameB, firstMask: maskA, secondMask: maskB, edge, at });
    }
  }
  return found;
}

/** TL-04: every join of two tiles of a set matches. */
export const tileEdges: Check = {
  id: 'tile-edges',
  rules: ['TL-04'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const table = tileTableOf(input.atlas);
    if (table === null) return [];
    const cells = new Map<number, CheckCell>(input.cells.map((cell) => [cell.index, cell]));
    const grids = new Map<number, CellGrid | undefined>();
    const gridOfFrame = (frame: number): CellGrid | undefined => {
      if (!grids.has(frame)) grids.set(frame, cells.has(frame) ? gridOf(input, cells.get(frame)!) : undefined);
      return grids.get(frame);
    };
    const byTile = new Map<number, EdgeMismatch[]>();
    for (const mismatch of mismatchesOf(table.connect, table.frames, gridOfFrame, sameMaterial(input.lock))) byTile.set(mismatch.first, [...(byTile.get(mismatch.first) ?? []), mismatch]);
    const findings: Finding[] = [];
    for (const [frame, list] of [...byTile].sort((p, q) => p[0] - q[0])) {
      if (list.length <= THRESHOLDS['TL-04']) continue;
      const cell = cells.get(frame)!;
      const grid = gridOfFrame(frame)!;
      const first = list[0];
      const x = first.edge === 'east' ? grid.width - 1 : first.at;
      const y = first.edge === 'east' ? first.at : grid.height - 1;
      findings.push({
        rule: 'TL-04',
        tier: 'A1',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x,
        y,
        measured: list.length,
        threshold: THRESHOLDS['TL-04'],
        hint: `the ${first.edge} edge of this tile (mask ${first.firstMask}) does not match the ${first.edge === 'east' ? 'west' : 'north'} edge of the tile at frame ${first.second} (mask ${first.secondMask}) where they meet, first at ${first.edge === 'east' ? 'row' : 'column'} ${first.at}, and ${list.length} join${list.length === 1 ? '' : 's'} of this tile differ in all: draw the facing edge of every tile that is open on that side as the same material, so the two tiles meet without a step; to accept it, add an override { "target": "${input.sheet}", "field": "rule:TL-04", "reason": "..." }`,
      });
    }
    return findings;
  },
};
