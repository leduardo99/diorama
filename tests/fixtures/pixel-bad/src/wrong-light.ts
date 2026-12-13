import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/**
 * A block whose selective outline leans the wrong way for the light of the lock (nw, OL-02): the lines on the north and west sides, which face the
 * light, are darker than the fill, and those on the south and east sides lighter. Drawn by hand, with no corner pixels, one pixel thick. The lock
 * records an override that lets this asset draw its own outline.
 */
export const wrongLight = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  outline: false,
  render(ctx) {
    ctx.rect(5, 5, 6, 6, 'amber.1');
    ctx.hLine(5, 4, 6, 'amber.0');
    ctx.vLine(4, 5, 6, 'amber.0');
    ctx.hLine(5, 11, 6, 'amber.2');
    ctx.vLine(11, 5, 6, 'amber.2');
  },
});
