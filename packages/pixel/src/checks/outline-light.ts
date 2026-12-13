/**
 * OL-02, selective outline light (CHK-02, D-10): with `outline.mode` `selective`, the outline leans with the light. On a straight edge
 * facing the light the line is lighter than the fill it borders; on an edge facing away from it or across it, darker. The pass of
 * `../outline.ts` draws exactly this (one ramp step lighter or darker), and the outline token is allowed on either side because the pass
 * falls back to it where a ramp ends.
 *
 * The side of an edge is read the way the pass reads it: the direction of the open clear pixel beside the line, taken against the light
 * reduced to its eight directions (`lightStep`); a side with a component along the light is lit, a side at right angles or against it is not.
 * Only pixels on a straight edge are judged (one open clear pixel on one side, one fill pixel on the opposite side, nothing else
 * inside), where both the fill and the side are certain; corners and notches are left alone, and a line that is the very color of its fill
 * is not a line to judge. It raises one finding per cell, at the first pixel in reading order, measured as how much lighter the line is
 * than the fill toward the side it should lean (a negative number is a line leaning the wrong way).
 */

import { hexToOklab } from '@diorama/core/color';
import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { lightStep } from '../light.js';
import { boundaryAt, gridOf, hexOfKey, keyAt, lockViewOf, openClear, opaqueAt, ORTHOGONAL, type CellGrid, type LockView } from './grid.js';
import { THRESHOLDS } from './thresholds.js';

const lightness = (key: number): number => hexToOklab(hexOfKey(key)).L;

/** One wrong pixel: where it is, and how much lighter than its fill it is toward the side it should lean (below 0 is wrong). */
export interface WrongLight {
  x: number;
  y: number;
  lean: number;
}

/** The straight-edge outline pixels of a cell that lean the wrong way, in reading order. A lock with no usable light judges nothing. */
export function wrongLightOf(grid: CellGrid, lock: LockView): WrongLight[] {
  if (lock.outlineMode !== 'selective') return [];
  let step: readonly [number, number];
  try {
    step = lightStep(lock.light);
  } catch {
    return [];
  }
  const found: WrongLight[] = [];
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (!boundaryAt(grid, x, y)) continue;
      const key = keyAt(grid, x, y);
      if (key === lock.outlineKey) continue;
      const open = ORTHOGONAL.filter(([dx, dy]) => openClear(grid, x + dx, y + dy));
      const inner = ORTHOGONAL.filter(([dx, dy]) => opaqueAt(grid, x + dx, y + dy) && !boundaryAt(grid, x + dx, y + dy));
      if (open.length !== 1 || inner.length !== 1) continue;
      const [dx, dy] = open[0];
      if (inner[0][0] !== -dx || inner[0][1] !== -dy) continue;
      const fill = keyAt(grid, x - dx, y - dy);
      if (fill === key) continue;
      const lit = dx * step[0] + dy * step[1] > 0;
      const lean = (lit ? 1 : -1) * (lightness(key) - lightness(fill));
      if (lean < THRESHOLDS['OL-02']) found.push({ x, y, lean });
    }
  }
  return found;
}

/** OL-02: in selective mode, no cell has an outline that leans away from the light. */
export const outlineLight: Check = {
  id: 'outline-light',
  rules: ['OL-02'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const lock = lockViewOf(input.lock);
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const found = wrongLightOf(gridOf(input, cell), lock);
      if (found.length === 0) continue;
      const [first] = found;
      findings.push({
        rule: 'OL-02',
        tier: 'A1',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x: first.x,
        y: first.y,
        measured: first.lean,
        threshold: THRESHOLDS['OL-02'],
        hint: `${found.length} pixel${found.length === 1 ? '' : 's'} of this cell's outline lean the wrong way for the light (${lock.light?.direction ?? 'light vector'}), the first at ${first.x},${first.y}: make the line lighter than its fill on the lit side and darker on the shaded side, or let ctx.outline() draw it; to accept it, add an override { "target": "${input.sheet}", "field": "rule:OL-02", "reason": "..." }`,
      });
    }
    return findings;
  },
};
