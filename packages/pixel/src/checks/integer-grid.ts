/**
 * PX-04, integer grid (CHK-02, D-08, D-22): a pixel sheet is written at a whole-number scale, so each art pixel is one block of the
 * same size. Exact. The scale is the atlas's `meta.scale` (the lock's `pixel.exportScale` for an image given without an atlas); a
 * sheet at scale 1 has only the first test, since every block is one pixel. At most one finding per cell, for the first problem:
 * the scale is not a whole number, the image is not a multiple of the scale (both reported once, on the first cell), the cell's
 * position or size is not a multiple of the scale, or a block of scale by scale pixels, counted from the cell's corner, is not one color
 * (the first in reading order, with the number of such blocks as the measured value). A fully clear block is one color whatever bytes it holds.
 */

import type { Check, CheckCell, CheckInput, Finding } from '@diorama/core/checks';

const isWhole = (value: number): boolean => Number.isInteger(value) && value >= 1;

/** A finding at a cell's first pixel, or at a given art pixel of it. */
function found(input: CheckInput, cell: CheckCell, at: { x: number; y: number }, measured: number | string, threshold: number | string, hint: string): Finding {
  return {
    rule: 'PX-04',
    tier: 'A1',
    sheet: input.sheet,
    cell: cell.index,
    frame: cell.frame,
    x: at.x,
    y: at.y,
    measured,
    threshold,
    hint: `${hint}; to accept it, add an override { "target": "${input.sheet}", "field": "rule:PX-04", "reason": "..." }`,
  };
}

/** What a pixel is for the comparison of a block: its RGBA as one number, with every clear pixel the same. */
function keyAt(pixels: Uint8Array, at: number): number {
  const alpha = pixels[at + 3];
  return alpha === 0 ? 0 : ((pixels[at] << 24) | (pixels[at + 1] << 16) | (pixels[at + 2] << 8) | alpha) >>> 0;
}

/** The sheet-level problem, if any: a scale that is not whole, or an image that is not a multiple of it. */
function sheetProblem(input: CheckInput, cell: CheckCell): Finding | null {
  const scale = input.scale;
  const origin = { x: 0, y: 0 };
  if (!isWhole(scale)) return found(input, cell, origin, scale, 'a whole number', `the sheet is written at scale ${scale}, which is not a whole number: every art pixel becomes a block of uneven size; export at a whole-number scale`);
  if (input.width % scale !== 0 || input.height % scale !== 0) return found(input, cell, origin, `${input.width}x${input.height}`, `multiples of ${scale}`, `the image is ${input.width}x${input.height}, not a multiple of its scale ${scale}: the art pixels are not whole blocks`);
  return null;
}

/** The problem of one cell, if any, once the sheet's scale is whole. */
function cellProblem(input: CheckInput, cell: CheckCell): Finding | null {
  const scale = input.scale;
  const origin = { x: 0, y: 0 };
  for (const [name, value] of [['x', cell.x], ['y', cell.y], ['width', cell.width], ['height', cell.height]] as const) {
    if (value % scale !== 0) return found(input, cell, origin, value, `a multiple of ${scale}`, `the cell's ${name} is ${value}, not a multiple of the scale ${scale}: its art pixels do not start on the grid`);
  }
  if (scale === 1) return null;
  const width = Math.min(cell.width, input.width - cell.x);
  const height = Math.min(cell.height, input.height - cell.y);
  let uneven = 0;
  let first: { x: number; y: number } | null = null;
  for (let by = 0; by + scale <= height; by += scale) {
    for (let bx = 0; bx + scale <= width; bx += scale) {
      const corner = keyAt(input.pixels, ((cell.y + by) * input.width + cell.x + bx) * 4);
      let same = true;
      for (let dy = 0; dy < scale && same; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          if (keyAt(input.pixels, ((cell.y + by + dy) * input.width + cell.x + bx + dx) * 4) !== corner) {
            same = false;
            break;
          }
        }
      }
      if (same) continue;
      uneven++;
      if (first === null) first = { x: bx / scale, y: by / scale };
    }
  }
  if (first === null) return null;
  return found(input, cell, first, uneven, 0, `${uneven} block${uneven === 1 ? '' : 's'} of ${scale}x${scale} pixels in this cell ${uneven === 1 ? 'is' : 'are'} not one color (the first is art pixel ${first.x},${first.y}): a detail drawn at another pixel size, or a resize by a fractional factor; redraw it at the size of an art pixel`);
}

/** PX-04: the sheet is written at a whole-number scale and each art pixel is one uniform block of it. */
export const integerGrid: Check = {
  id: 'integer-grid',
  rules: ['PX-04'],
  tier: 'A1',
  scope: 'sheet',
  run(input) {
    if (input.pixels.length < input.width * input.height * 4 || input.cells.length === 0) return [];
    const findings: Finding[] = [];
    const sheet = sheetProblem(input, input.cells[0]);
    if (sheet && !isWhole(input.scale)) return [sheet];
    for (const cell of input.cells) {
      const problem = (cell === input.cells[0] ? sheet : null) ?? cellProblem(input, cell);
      if (problem) findings.push(problem);
    }
    return findings;
  },
};
