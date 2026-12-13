/**
 * PX-05, orphan pixels (CHK-02, D-27): an opaque pixel that touches no other opaque pixel, on any of its eight sides, inside its cell,
 * is a finding unless its color is one of the lock's highlight tokens (`palette.highlights`: an eye glint, a spark). There is no
 * heuristic: a lone pixel in any other token fails, a lone pixel in a highlight token passes, a component of two or more pixels is
 * never an orphan. It raises one finding per cell, at the first orphan in reading order, with the count in the hint. Components are
 * judged inside their cell only, so a pixel is never joined to a neighbouring cell's art.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { gridOf, hexOfKey, keyAt, lockViewOf, opaqueAt, type CellGrid, type LockView } from './grid.js';
import { THRESHOLDS } from './thresholds.js';

const EIGHT: ReadonlyArray<readonly [number, number]> = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

/** The orphans of a cell in reading order: opaque pixels with no opaque neighbour that are not a highlight. */
export function orphansOf(grid: CellGrid, lock: LockView): { x: number; y: number; key: number }[] {
  const found: { x: number; y: number; key: number }[] = [];
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const key = keyAt(grid, x, y);
      if (key < 0 || lock.highlights.has(key)) continue;
      if (EIGHT.every(([dx, dy]) => !opaqueAt(grid, x + dx, y + dy))) found.push({ x, y, key });
    }
  }
  return found;
}

/** PX-05: no cell holds a lone pixel that is not a highlight. */
export const orphans: Check = {
  id: 'orphans',
  rules: ['PX-05'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const lock = lockViewOf(input.lock);
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const found = orphansOf(gridOf(input, cell), lock);
      if (found.length === 0) continue;
      const [first] = found;
      findings.push({
        rule: 'PX-05',
        tier: 'A1',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x: first.x,
        y: first.y,
        measured: 1,
        threshold: THRESHOLDS['PX-05'],
        hint: `${found.length} lone pixel${found.length === 1 ? '' : 's'} in this cell, the first of color ${hexOfKey(first.key)}: join it to the art, remove it, or make it a highlight by listing its token in palette.highlights of style.lock.json; to accept it, add an override { "target": "${input.sheet}", "field": "rule:PX-05", "reason": "..." }`,
      });
    }
    return findings;
  },
};
