/**
 * The drawings of the fixtures project: plain solids made only from theme materials, so the image gate sees every
 * stage of the volume engine (flat faces, form shading, a sloped face, a flat outlined shape, a floor tile).
 * Each sheet in `sheets/` re-exports one of these and nothing else.
 */

import { defineAsset } from '@core';
import { Frame3, Solid, Stage, vec3 } from '@core/volume';
import { CAMERA, VOLUMES } from './theme';

/** A box in cloth: three flat faces, each a tone of the ramp, inside one contour. */
export const cube = defineAsset({
  width: 96,
  height: 96,
  scale: 2,
  directions: 8,
  pivot: { x: 48, y: 72 },
  data: { role: 'prop' },
  render({ ctx, facing = Math.PI / 2 }) {
    const stage = new Stage(CAMERA.at({ x: 48, y: 72 }));
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 0), facing), 32, 32, 32), VOLUMES.cloth);
    stage.draw(ctx);
  },
});
