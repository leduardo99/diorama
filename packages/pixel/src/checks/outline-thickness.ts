/**
 * OL-01, outline thickness (CHK-02): an outline is one pixel thick across its edge. A block of 2 by 2 pixels of one color whose two outer
 * pixels face open clear space is an outline two pixels thick or more. In `single` mode only the outline token is held to this, because
 * every pixel of the line is that color; in `selective` mode the line takes several colors, so any color is, and a mode of `none` has no
 * outline to measure. A hand drawn outline faces the rule too: switching the pass off exempts nothing but the pass itself.
 *
 * It raises one finding per cell, at the first block in reading order (its outer pixel nearest the top left), with how many pixels deep
 * the same color runs as the measured value. An outline made by `ctx.outline()` is one pixel thick by construction, as long as the fill
 * it surrounds is not the line's own color.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { gridOf, keyAt, lockViewOf, openClear, ORTHOGONAL, type CellGrid, type LockView } from './grid.js';
import { THRESHOLDS } from './thresholds.js';

/** The side of the largest square of one color that has `(x, y)` as its outer corner and runs away from the open side `(dx, dy)` and along `(sx, sy)`: how thick the stroke is there. */
function thickness(grid: CellGrid, x: number, y: number, dx: number, dy: number, sx: number, sy: number, key: number): number {
  let k = 1;
  for (;;) {
    const next = k + 1;
    let whole = true;
    for (let i = 0; i < next && whole; i++) for (let j = 0; j < next && whole; j++) if (keyAt(grid, x + sx * i - dx * j, y + sy * i - dy * j) !== key) whole = false;
    if (!whole) return k;
    k = next;
  }
}

/** The thick places of a cell in reading order: the outer pixel of the block, which way the open side lies, and how deep the color runs. */
export function thickOutlinesOf(grid: CellGrid, lock: LockView): { x: number; y: number; thickness: number }[] {
  if (lock.outlineMode !== 'single' && lock.outlineMode !== 'selective') return [];
  const found: { x: number; y: number; thickness: number }[] = [];
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const key = keyAt(grid, x, y);
      if (key < 0) continue;
      if (lock.outlineMode === 'single' && key !== lock.outlineKey) continue;
      let across = 0;
      for (const [dx, dy] of ORTHOGONAL) {
        if (!openClear(grid, x + dx, y + dy)) continue;
        // The neighbour along the edge, one fixed side so a block is not counted from both of its outer pixels.
        const sx = dy !== 0 ? 1 : 0;
        const sy = dx !== 0 ? 1 : 0;
        if (keyAt(grid, x + sx, y + sy) !== key || !openClear(grid, x + sx + dx, y + sy + dy)) continue;
        across = Math.max(across, thickness(grid, x, y, dx, dy, sx, sy, key));
      }
      if (across > THRESHOLDS['OL-01']) found.push({ x, y, thickness: across });
    }
  }
  return found;
}

/** OL-01: no cell has an outline thicker than one pixel. */
export const outlineThickness: Check = {
  id: 'outline-thickness',
  rules: ['OL-01'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const lock = lockViewOf(input.lock);
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const found = thickOutlinesOf(gridOf(input, cell), lock);
      if (found.length === 0) continue;
      const [first] = found;
      findings.push({
        rule: 'OL-01',
        tier: 'A1',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x: first.x,
        y: first.y,
        measured: first.thickness,
        threshold: THRESHOLDS['OL-01'],
        hint: `the outline of this cell is ${first.thickness} pixels thick at ${first.x},${first.y} (${found.length} place${found.length === 1 ? '' : 's'}): redraw it one pixel thick, or let ctx.outline() draw it; to accept it, add an override { "target": "${input.sheet}", "field": "rule:OL-01", "reason": "..." }`,
      });
    }
    return findings;
  },
};
