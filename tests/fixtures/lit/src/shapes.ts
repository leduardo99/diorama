/**
 * The drawings of the lit fixture: a ball, a lamp and a turntable of boxes, each drawn with `stage.draw(ctx, context)` so the exporter's second render of the sheet gives its normal map,
 * and nothing else on the canvas (a map pass reads the canvas and writes it back). The lamp's bulb is one flat piece in the emissive token `glow`, which the exporter
 * derives the emissive map from. The sphere test of the Phaser bench (tests/phaser/lit.test.ts) lights the ball from every side.
 */

import { defineAsset } from '@diorama/core';
import { Polygon } from '@diorama/draw';
import { Frame3, Round, Solid, Stage, vec3 } from '@diorama/volume';
import { CAMERA, PALETTES, VOLUMES } from './theme';

/** One prop on a 96 x 96 cell, standing at (48, 72). */
const PROP = { width: 96, height: 96, scale: 2, pivot: { x: 48, y: 72 }, data: { role: 'prop' } } as const;

/** A ball in clay: the sphere the bench's light circles, a unit normal at every pixel it covers. */
export const sphere = defineAsset({
  ...PROP,
  render({ ctx, pass, facing = Math.PI / 2 }) {
    const stage = new Stage(CAMERA.at(PROP.pivot));
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 24), facing), 24, 24, 24), VOLUMES.clay);
    stage.draw(ctx, { pass });
  },
});

/** A lamp post in wood with a bulb: the bulb is a flat piece in `glow`, so it stays bright whatever light falls on the post. */
export const lamp = defineAsset({
  ...PROP,
  height: 128,
  pivot: { x: 48, y: 104 },
  render({ ctx, pass, facing = Math.PI / 2 }) {
    const cam = CAMERA.at({ x: 48, y: 104 });
    const stage = new Stage(cam);
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 0), facing), 6, 6, 62), VOLUMES.wood);
    stage.custom(vec3(0, 0, 70), (c) => {
      const at = cam.project(vec3(0, 0, 70));
      Polygon.circle(9, { cx: at.x, cy: at.y }).fill(c, PALETTES.glow);
    });
    stage.draw(ctx, { pass });
  },
});

/**
 * A box in clay turned to four facings, on two frames (it rises on the second): a sheet of eight cells, so a picture larger than a renderer's textures is cut in bands of whole
 * cells and every cell has its own normals (the faces turn with the facing).
 */
export const turntable = defineAsset({
  ...PROP,
  frames: 2,
  directions: 4,
  render({ ctx, pass, facing = Math.PI / 2, frameIndex }) {
    const stage = new Stage(CAMERA.at(PROP.pivot));
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 4 * frameIndex), facing), 28, 28, 28), VOLUMES.clay);
    stage.draw(ctx, { pass });
  },
});
