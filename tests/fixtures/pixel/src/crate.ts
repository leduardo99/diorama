import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** A 16x16 crate drawn from the lock's tokens alone: the first pixel sheet, the one every pixel test starts from. */
export const crate = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 15 },
  render({ rect, rectOutline, hLine, vLine, line }) {
    rect(0, 2, 16, 14, 'neutral.0');
    rect(1, 3, 14, 12, 'amber.1');
    rectOutline(1, 3, 14, 12, 'amber.0');
    hLine(2, 4, 12, 'amber.3');
    vLine(5, 4, 10, 'amber.0');
    vLine(10, 4, 10, 'amber.0');
    line(2, 4, 13, 13, 'amber.2');
  },
});
