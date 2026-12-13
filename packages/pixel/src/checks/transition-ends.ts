/**
 * AN-02, a transition starts and ends on its stills (CHK-02): a clip with `from` and `to` is the change from one still state to another, a
 * chest opening from closed to open. Its first frame is the `from` still and its last frame is the `to` still, pixel for pixel, so a game that
 * shows the still before the clip and after it sees no jump at either end. It counts the pixels that differ between a transition's end and the
 * still it should be, in each direction (row) of the sheet. It raises one finding for each end that differs, on that end's cell, at the first
 * differing pixel in reading order, and its measured value is how many pixels differ. A state the atlas has no still for is a finding on the first frame.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { cellOf, clipsOf, difference, gridAt, stillOf, stripOf } from './motion.js';
import { THRESHOLDS } from './thresholds.js';

/** AN-02: every transition begins on its `from` still and ends on its `to` still. */
export const transitionEnds: Check = {
  id: 'transition-ends',
  rules: ['AN-02'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const findings: Finding[] = [];
    const { columns, rows } = stripOf(input.cells);
    for (const clip of clipsOf(input.atlas)) {
      if (clip.from === undefined || clip.to === undefined || clip.columns.length === 0) continue;
      const ends = [
        { name: 'first', state: clip.from, column: clip.columns[0], index: 0 },
        { name: 'last', state: clip.to, column: clip.columns[clip.columns.length - 1], index: clip.columns.length - 1 },
      ];
      for (let row = 0; row < rows; row++) {
        for (const end of ends) {
          const cell = cellOf(input.cells, columns, row, end.column);
          if (!cell) continue;
          const still = stillOf(input.atlas, end.state);
          if (still === null) {
            findings.push({
              rule: 'AN-02', tier: 'A1', sheet: input.sheet, cell: cell.index, frame: cell.frame, x: 0, y: 0,
              measured: `no still "${end.state}"`, threshold: THRESHOLDS['AN-02'],
              hint: `the transition "${clip.name}" joins "${clip.from}" to "${clip.to}", and the sheet has no one-cell state named "${end.state}": declare it in states, so the ${end.name} frame has a still to equal; to accept it, add an override { "target": "${input.sheet}", "field": "rule:AN-02", "reason": "..." }`,
            });
            continue;
          }
          const a = gridAt(input, columns, row, end.column);
          const b = gridAt(input, columns, row, still);
          if (!a || !b) continue;
          const found = difference(a, b);
          if (found.count <= THRESHOLDS['AN-02']) continue;
          findings.push({
            rule: 'AN-02', tier: 'A1', sheet: input.sheet, cell: cell.index, frame: cell.frame, x: found.x, y: found.y,
            measured: found.count, threshold: THRESHOLDS['AN-02'],
            hint: `the ${end.name} frame (${end.index}) of the transition "${clip.name}" differs from the still "${end.state}" in ${found.count} pixel${found.count === 1 ? '' : 's'}, the first at ${found.x},${found.y}: draw it with ctx.drawState('${end.state}') or the same calls, so the clip meets its still with no jump; to accept it, add an override { "target": "${input.sheet}", "field": "rule:AN-02", "reason": "..." }`,
          });
        }
      }
    }
    return findings;
  },
};
