import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/**
 * A diagonal line of the outline token drawn by hand with an extra pixel at every step, so each step is an L instead of a corner touch (PX-06):
 * the lock records an override that lets this asset draw its own outline. Twelve of its pixels are doubles; the finding is at the first in reading order, 5,4 of the cell.
 */
export const doubles = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  outline: false,
  render(ctx) {
    ctx.drawMatrix(['oo......', '.oo.....', '..oo....', '...oo...', '....oo..', '.....oo.', '......oo'], { o: 'neutral.0' }, 4, 4);
  },
});
