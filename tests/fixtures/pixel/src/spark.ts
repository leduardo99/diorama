import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/**
 * A 16x16 spark that grows in four frames and drifts up one pixel each frame (offsets the clip declares), once. It is an effect: a game plays it
 * where something is struck, and it names the frame it is born on.
 */
export const spark = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 10 },
  clips: {
    burst: {
      frames: 4,
      fps: 12,
      offsets: [{ x: 0, y: 0 }, { x: 0, y: -1 }, { x: 0, y: -2 }, { x: 0, y: -3 }],
      events: [{ frame: 0, name: 'spawn' }],
    },
  },
  render(ctx) {
    const frame = ctx.clip!.frame;
    const size = 2 + 2 * frame;
    const at = 10 - size / 2;
    ctx.ellipse(8 - size / 2, at, size, size, 'amber.2', true);
    if (frame >= 1) ctx.ellipse(8 - (size - 2) / 2, at + 1, size - 2, size - 2, 'amber.3', true);
    ctx.outline();
  },
});
