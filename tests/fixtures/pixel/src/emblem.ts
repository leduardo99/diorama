import { Polygon } from '@diorama/draw';
import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** The shield: six corners, drawn as a vector silhouette and turned into pixels by scanline. */
const SHIELD = Polygon.fromPoints([
  { x: 4, y: 4 },
  { x: 12, y: 2 },
  { x: 20, y: 4 },
  { x: 20, y: 13 },
  { x: 12, y: 22 },
  { x: 4, y: 13 },
]);

/** The star on it: a star of `Polygon.star` has a point up. */
const STAR = Polygon.star(5, 6.5, 2.7).translate(12, 11.5);

/**
 * A 24x24 emblem from vector silhouettes: the shield and the star are filled by scanline, the shield is shaded by the way a dome
 * faces the light, and the lock's outline rule is the last step. Only tokens are named, so the picture is the lock's palette.
 */
export const emblem = definePixelAsset({
  lock,
  width: 24,
  height: 24,
  pivot: { x: 12, y: 22 },
  render(ctx) {
    ctx.fillContours([SHIELD.toPoints()], 'nonzero', 'blue.1');
    // The surface bulges toward the viewer like a dome centred on the cell: its normal tips away from the centre.
    ctx.shade(
      { x: 0, y: 0, w: 24, h: 24 },
      (x, y) => {
        const nx = (x + 0.5 - 12) / 10;
        const ny = (y + 0.5 - 12) / 10;
        return { x: nx, y: ny, z: Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny)) };
      },
      ctx.ramp('blue'),
    );
    ctx.fillContours([STAR.toPoints()], 'nonzero', 'amber.2');
    ctx.outline();
  },
});
