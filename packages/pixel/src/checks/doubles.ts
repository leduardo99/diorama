/**
 * PX-06, doubles (CHK-02, D-10): a pixel of the outline that only bends the line by one step. A one pixel line that turns a corner with
 * a short step is drawn with the corner pixel too many: take it out and its two neighbours still touch, so the line is thinner and
 * cleaner. A corner whose two arms both run straight for `CORNER_ARM` pixels is a real corner, not a double.
 *
 * The predicate is `isDoublePixel` of `../outline.ts`, the one the outline pass takes its own bends out with, so the pass's output never
 * fails this check and a hand drawn line is held to what the pass does. Which pixels are the line depends on the lock's outline mode:
 * `single` is every pixel of the outline token, `selective` is every pixel on the edge of the picture with a pixel of another color behind it (its colors vary with the light, so the fill is told from the line by color),
 * `none` has no line. It raises one finding per cell, at the first double, with the count of them as the measured value.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { IndexedBuffer } from '../buffer.js';
import { isDoublePixel } from '../outline.js';
import { gridOf, keyAt, lineAt, lockViewOf, type CellGrid, type LockView } from './grid.js';
import { THRESHOLDS } from './thresholds.js';

/** The pixels of a cell that are its outline under the lock's mode, as a buffer of 1 (line) and 0 (not). Null when the lock draws no outline. */
export function lineMaskOf(grid: CellGrid, lock: LockView): IndexedBuffer | null {
  if (lock.outlineMode !== 'single' && lock.outlineMode !== 'selective') return null;
  if (lock.outlineMode === 'single' && lock.outlineKey === null) return null;
  if (grid.width < 1 || grid.height < 1) return null;
  const mask = new IndexedBuffer(grid.width, grid.height);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const line = lock.outlineMode === 'single' ? keyAt(grid, x, y) === lock.outlineKey : lineAt(grid, x, y, lock.outlineKey);
      if (line) mask.set(x, y, 1);
    }
  }
  return mask;
}

/** The doubles of a cell in reading order. */
export function doublesOf(grid: CellGrid, lock: LockView): { x: number; y: number }[] {
  const mask = lineMaskOf(grid, lock);
  if (mask === null) return [];
  const found: { x: number; y: number }[] = [];
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) if (isDoublePixel(mask, x, y, (index) => index === 1)) found.push({ x, y });
  return found;
}

/** PX-06: no cell has a double in its outline. */
export const doubles: Check = {
  id: 'doubles',
  rules: ['PX-06'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const lock = lockViewOf(input.lock);
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const found = doublesOf(gridOf(input, cell), lock);
      if (found.length <= THRESHOLDS['PX-06']) continue;
      const [first] = found;
      findings.push({
        rule: 'PX-06',
        tier: 'A1',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x: first.x,
        y: first.y,
        measured: found.length,
        threshold: THRESHOLDS['PX-06'],
        hint: `${found.length} pixel${found.length === 1 ? '' : 's'} of this cell's outline only bend the line by one step, the first at ${first.x},${first.y}: take the corner pixel out so its neighbours touch diagonally, or let ctx.outline() draw the line; to accept it, add an override { "target": "${input.sheet}", "field": "rule:PX-06", "reason": "..." }`,
      });
    }
    return findings;
  },
};
