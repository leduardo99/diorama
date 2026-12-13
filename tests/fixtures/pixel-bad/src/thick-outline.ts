import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** A block with an outline of the outline token drawn two pixels thick by hand (OL-01). The lock records an override that lets this asset draw its own outline. */
export const thickOutline = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  outline: false,
  render(ctx) {
    ctx.rect(3, 3, 10, 10, 'neutral.0');
    ctx.rect(5, 5, 6, 6, 'amber.1');
  },
});
