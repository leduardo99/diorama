import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** A 16x16 prop that spends five colors where the lock allows four (PX-02): the one finding of this project, at the first pixel of the fifth color. */
export const overBudget = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 15 },
  render({ rect }) {
    rect(0, 0, 16, 16, 'neutral.0');
    rect(2, 2, 12, 12, 'amber.1');
    rect(4, 4, 8, 8, 'amber.2');
    rect(6, 6, 4, 4, 'amber.3');
    rect(7, 7, 2, 2, 'red.2');
  },
});
