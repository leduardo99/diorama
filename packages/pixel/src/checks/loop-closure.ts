/**
 * AN-01, a loop must close as gently as it runs (CHK-02): a clip that says `loop: true` plays its last frame and then its first again, so the
 * step from the last frame back to the first is one more step of the animation. It may be no bigger than the biggest step the clip
 * takes between two of its own frames, where a step is the number of pixels that differ between two cells. A loop that closes with a bigger step than
 * it ever takes inside itself jumps once every time it comes round. Each direction (row) of the sheet is judged alone. It raises one finding
 * for each clip and direction that fails, on the last frame, at the first pixel in reading order where that frame differs from the first one, and its measured value is how many pixels the
 * closing step is over the biggest step.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { cellOf, clipsOf, difference, gridAt, stripOf } from './motion.js';
import { THRESHOLDS } from './thresholds.js';

/** AN-01: no looping clip closes with a bigger step than its own biggest. */
export const loopClosure: Check = {
  id: 'loop-closure',
  rules: ['AN-01'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const findings: Finding[] = [];
    const { columns, rows } = stripOf(input.cells);
    for (const clip of clipsOf(input.atlas)) {
      if (!clip.loop || clip.columns.length < 2) continue;
      for (let row = 0; row < rows; row++) {
        const grids = clip.columns.map((column) => gridAt(input, columns, row, column));
        if (grids.some((grid) => grid === null)) continue;
        let biggest = { steps: -1, from: 0 };
        for (let i = 0; i + 1 < grids.length; i++) {
          const steps = difference(grids[i]!, grids[i + 1]!).count;
          if (steps > biggest.steps) biggest = { steps, from: i };
        }
        const last = grids.length - 1;
        const closing = difference(grids[last]!, grids[0]!);
        const over = closing.count - biggest.steps;
        if (over <= THRESHOLDS['AN-01']) continue;
        const cell = cellOf(input.cells, columns, row, clip.columns[last])!;
        findings.push({
          rule: 'AN-01',
          tier: 'A1',
          sheet: input.sheet,
          cell: cell.index,
          frame: cell.frame,
          x: closing.x,
          y: closing.y,
          measured: over,
          threshold: THRESHOLDS['AN-01'],
          hint: `the loop "${clip.name}" closes from its last frame (${last}) to its first (0) with a step of ${closing.count} pixels, and the biggest step inside it is ${biggest.steps} (frame ${biggest.from} to ${biggest.from + 1}), ${over} more: change the last frame so it leads into the first as gently as the others lead into each other, or take loop: true out of the clip if it plays once; to accept it, add an override { "target": "${input.sheet}", "field": "rule:AN-01", "reason": "..." }`,
        });
      }
    }
    return findings;
  },
};
