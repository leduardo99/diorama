import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** An outlined block with a spike of 4 pixels, one wide, drawn after the outline pass so nothing wraps it (PX-10): the one finding of this sheet, at the spike's first pixel, 8,3. */
export const protrusion = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  render(ctx) {
    ctx.rect(5, 8, 6, 6, 'amber.1');
    ctx.outline();
    ctx.vLine(8, 3, 4, 'amber.1');
  },
});
