/**
 * PX-10, thin protrusions (CHK-02): a part of a picture that sticks out one pixel wide for more than `THRESHOLDS['PX-10']` pixels, like a
 * limb, a branch or a tail drawn as a single line. The run is found on the picture itself, not on the outline: a straight run of
 * opaque pixels, horizontal or vertical, whose every pixel has a clear pixel (or the cell's border) on both of its sides across the run,
 * which is attached to the rest of the picture at exactly one end and ends in clear pixels at the other. The edge of a shape, outline
 * included, has the shape on one side, so it never counts, and a pixel line that is the whole picture (no attachment) is not a protrusion
 * either. Diagonal thin lines are not looked for. It raises one finding per cell, at the first run in reading order, with its length as
 * the measured value.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { gridOf, opaqueAt, type CellGrid } from './grid.js';
import { THRESHOLDS } from './thresholds.js';

/** Whether a pixel is opaque with no opaque pixel on the two sides across `axis` (`h` for a horizontal run: up and down; `v` for a vertical run: left and right). */
function thin(grid: CellGrid, x: number, y: number, axis: 'h' | 'v'): boolean {
  if (!opaqueAt(grid, x, y)) return false;
  return axis === 'h' ? !opaqueAt(grid, x, y - 1) && !opaqueAt(grid, x, y + 1) : !opaqueAt(grid, x - 1, y) && !opaqueAt(grid, x + 1, y);
}

/** The thin runs of a cell in reading order of their first pixel: where they start, how long they are, and which way. */
export function protrusionsOf(grid: CellGrid, longest: number): { x: number; y: number; length: number; axis: 'h' | 'v' }[] {
  const found: { x: number; y: number; length: number; axis: 'h' | 'v' }[] = [];
  for (const axis of ['h', 'v'] as const) {
    const [dx, dy] = axis === 'h' ? [1, 0] : [0, 1];
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (!thin(grid, x, y, axis) || thin(grid, x - dx, y - dy, axis)) continue; // the start of a maximal run
        let length = 0;
        while (thin(grid, x + dx * length, y + dy * length, axis)) length++;
        const before = opaqueAt(grid, x - dx, y - dy);
        const after = opaqueAt(grid, x + dx * length, y + dy * length);
        if (length > longest && before !== after) found.push({ x, y, length, axis });
      }
    }
  }
  return found.sort((a, b) => a.y - b.y || a.x - b.x || (a.axis < b.axis ? -1 : 1));
}

/** PX-10: no cell has a protrusion one pixel wide and long. */
export const protrusions: Check = {
  id: 'protrusions',
  rules: ['PX-10'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const grid = gridOf(input, cell);
      const found = protrusionsOf(grid, THRESHOLDS['PX-10']);
      if (found.length === 0) continue;
      const [first] = found;
      findings.push({
        rule: 'PX-10',
        tier: 'A1',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x: first.x,
        y: first.y,
        measured: first.length,
        threshold: THRESHOLDS['PX-10'],
        hint: `a part of this cell sticks out ${first.length} pixels long and one pixel wide (${found.length} such part${found.length === 1 ? '' : 's'}, the first ${first.axis === 'h' ? 'running right' : 'running down'} from ${first.x},${first.y}): make it two pixels wide or shorter; to accept it, add an override { "target": "${input.sheet}", "field": "rule:PX-10", "reason": "..." }`,
      });
    }
    return findings;
  },
};
