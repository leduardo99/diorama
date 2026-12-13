import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** A small outlined prop with one stray pixel in a body token, drawn after the outline pass so nothing wraps it (PX-05): the one finding of this sheet, at 13,3. */
export const orphan = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  render(ctx) {
    ctx.rect(5, 6, 6, 6, 'amber.1');
    ctx.outline();
    ctx.set(13, 3, 'amber.1');
  },
});
