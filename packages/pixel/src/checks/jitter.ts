/**
 * AN-03, a drawing moves by what the clip declares and by nothing else (CHK-02): between two consecutive frames of a clip, the part that is drawn
 * may sit one pixel off where the frame before it put it, and that is a jitter, not a motion, unless the clip declared it. It judges a shift of the
 * whole drawn part, the box that holds every drawn pixel keeping its size and moving its corner, because a frame that draws something else
 * (a flame that grows, a lid that lifts) changes the box and is no translation. The shift that the declared `offsets` of the two frames account for is taken
 * away (the offset of the second frame minus the offset of the first), and what is left is the shift the drawing made on its own. A looping clip is
 * judged from its last frame to its first as well. It raises one finding for each frame that was reached with a shift of its own, on that frame, at the
 * corner of its drawn box, and its measured value is the biggest of the two distances (across and down) in pixels: 1 is a jitter, and a larger one
 * is motion the clip did not declare.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { boundsOf, cellOf, clipsOf, gridAt, stripOf } from './motion.js';
import { THRESHOLDS } from './thresholds.js';

/** AN-03: between consecutive frames, a shift of the drawn part is the one the offsets declare. */
export const jitter: Check = {
  id: 'jitter',
  rules: ['AN-03'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const findings: Finding[] = [];
    const { columns, rows } = stripOf(input.cells);
    for (const clip of clipsOf(input.atlas)) {
      const count = clip.columns.length;
      if (count < 2) continue;
      for (let row = 0; row < rows; row++) {
        const boxes = clip.columns.map((column) => {
          const grid = gridAt(input, columns, row, column);
          return grid ? boundsOf(grid) : null;
        });
        const pairs: Array<[number, number]> = Array.from({ length: count - 1 }, (_, i) => [i, i + 1]);
        if (clip.loop) pairs.push([count - 1, 0]);
        for (const [from, to] of pairs) {
          const a = boxes[from];
          const b = boxes[to];
          if (!a || !b || a.w !== b.w || a.h !== b.h) continue;
          const declaredX = (clip.offsets?.[to].x ?? 0) - (clip.offsets?.[from].x ?? 0);
          const declaredY = (clip.offsets?.[to].y ?? 0) - (clip.offsets?.[from].y ?? 0);
          const dx = b.x - a.x - declaredX;
          const dy = b.y - a.y - declaredY;
          const measured = Math.max(Math.abs(dx), Math.abs(dy));
          if (measured <= THRESHOLDS['AN-03']) continue;
          const cell = cellOf(input.cells, columns, row, clip.columns[to])!;
          const moved = `${dx === 0 ? '' : `${Math.abs(dx)} pixel${Math.abs(dx) === 1 ? '' : 's'} ${dx > 0 ? 'right' : 'left'}`}${dx !== 0 && dy !== 0 ? ' and ' : ''}${dy === 0 ? '' : `${Math.abs(dy)} pixel${Math.abs(dy) === 1 ? '' : 's'} ${dy > 0 ? 'down' : 'up'}`}`;
          findings.push({
            rule: 'AN-03', tier: 'A1', sheet: input.sheet, cell: cell.index, frame: cell.frame, x: b.x, y: b.y,
            measured, threshold: THRESHOLDS['AN-03'],
            hint: `in the clip "${clip.name}", frame ${to} sits ${moved} from where frame ${from} put the drawing, and the clip's offsets do not declare it${measured === 1 ? ' (a one pixel shift that nobody asked for reads as a jitter)' : ''}: draw the frame in the same place, or declare the move in the clip's offsets; to accept it, add an override { "target": "${input.sheet}", "field": "rule:AN-03", "reason": "..." }`,
          });
        }
      }
    }
    return findings;
  },
};
