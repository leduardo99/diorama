/**
 * The drawings of the lit fixture: a ball, a lamp and a turntable of boxes, each drawn with `stage.draw(ctx, context)` so the exporter's second render of the sheet gives its normal map,
 * and nothing else on the canvas (a map pass reads the canvas and writes it back). The lamp's bulb is one flat piece in the emissive token `glow`, which the exporter
 * derives the emissive map from. The sphere test of the Phaser bench (tests/phaser/lit.test.ts) lights the ball from every side.
 */

import { defineAsset } from '@diorama/core';
import { Polygon, alpha } from '@diorama/draw';
import { Frame3, Round, Solid, Stage, vec3 } from '@diorama/volume';
import { CAMERA, PALETTES, VOLUMES } from './theme';

/** One prop on a 96 x 96 cell, standing at (48, 72). */
const PROP = { width: 96, height: 96, scale: 2, pivot: { x: 48, y: 72 }, data: { role: 'prop' } } as const;

/** A ball in clay: the sphere the bench's light circles, a unit normal at every pixel it covers. */
export const sphere = defineAsset({
  ...PROP,
  render(context) {
    const { ctx, facing = Math.PI / 2 } = context;
    const stage = new Stage(CAMERA.at(PROP.pivot));
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 24), facing), 24, 24, 24), VOLUMES.clay);
    stage.draw(ctx, context);
  },
});

/** A lamp post in wood with a bulb: the bulb is a flat piece in `glow`, so it stays bright whatever light falls on the post. */
export const lamp = defineAsset({
  ...PROP,
  height: 128,
  pivot: { x: 48, y: 104 },
  render(context) {
    const { ctx, facing = Math.PI / 2 } = context;
    const cam = CAMERA.at({ x: 48, y: 104 });
    const stage = new Stage(cam);
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 0), facing), 6, 6, 62), VOLUMES.wood);
    stage.custom(vec3(0, 0, 70), (c) => {
      const at = cam.project(vec3(0, 0, 70));
      Polygon.circle(9, { cx: at.x, cy: at.y }).fill(c, PALETTES.glow);
    });
    stage.draw(ctx, context);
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
  render(context) {
    const { ctx, facing = Math.PI / 2, frameIndex } = context;
    const stage = new Stage(CAMERA.at(PROP.pivot));
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 4 * frameIndex), facing), 28, 28, 28), VOLUMES.clay);
    stage.draw(ctx, context);
  },
});

/**
 * A ball in clay with a soft halo of light drawn over it and a flat opaque disc over its lower right: the halo is translucent, so it must not erase the ball's
 * normals under it, and the disc is opaque, so it hides them (and is flat). Both are `custom` pieces, drawn in 2D.
 */
export const halo = defineAsset({
  ...PROP,
  render(context) {
    const { ctx, facing = Math.PI / 2 } = context;
    const cam = CAMERA.at(PROP.pivot);
    const stage = new Stage(cam);
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 24), facing), 24, 24, 24), VOLUMES.clay);
    const at = cam.project(vec3(0, 0, 24));
    stage.custom(vec3(0, 0, 24), (c) => {
      const g = c.createRadialGradient(at.x, at.y, 0, at.x, at.y, 30);
      g.addColorStop(0, alpha(PALETTES.glow, 0.35));
      g.addColorStop(1, alpha(PALETTES.glow, 0));
      c.fillStyle = g;
      c.beginPath();
      c.arc(at.x, at.y, 30, 0, Math.PI * 2);
      c.fill();
    }, { bias: 50 });
    stage.custom(vec3(0, 0, 24), (c) => {
      Polygon.circle(5, { cx: at.x + 9, cy: at.y + 9 }).fill(c, PALETTES.wood);
    }, { bias: 60 });
    stage.draw(ctx, context);
  },
});
