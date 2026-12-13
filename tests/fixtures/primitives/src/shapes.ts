/**
 * The drawings of the fixtures project: plain solids and flat shapes made only from theme tokens, so the image gate
 * sees each stage of the engine (flat faces, form shading, a sloped face, an outlined flat shape, a floor tile).
 * Every sheet in `sheets/` re-exports one of these and nothing else.
 */

import { defineAsset } from '@diorama/core';
import { Polygon, ShapeStyle } from '@diorama/draw';
import {
  Frame3, Round, Solid, Stage, defineTileSet, floorTile, groundShadow, vec3,
  type SceneryCatalog, type ScenePiece,
} from '@diorama/volume';
import { SPACE } from './space';
import { CAMERA, GLOWS, RAMPS, STROKES, VOLUMES } from './theme';

/** One prop on a 96 x 96 cell, turned to each of 8 facings, standing at (48, 72). */
const PROP = { width: 96, height: 96, scale: 2, directions: 8, pivot: { x: 48, y: 72 }, data: { role: 'prop' } } as const;

/** A box in cloth: three flat faces, each a tone of the ramp, inside one contour. */
export const cube = defineAsset({
  ...PROP,
  render({ ctx, facing = Math.PI / 2 }) {
    const stage = new Stage(CAMERA.at(PROP.pivot));
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 0), facing), 32, 32, 32), VOLUMES.cloth);
    stage.draw(ctx);
  },
});

/** A ball in metal: form shading with a highlight, over a soft contact shadow. */
export const sphere = defineAsset({
  ...PROP,
  render({ ctx, facing = Math.PI / 2 }) {
    const cam = CAMERA.at(PROP.pivot);
    const stage = new Stage(cam);
    stage.custom(vec3(0, 0, 0), c => groundShadow(cam, vec3(0, 0, 0), 20, 20).fill(c, GLOWS.ground), { layer: 0 });
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 18), facing), 18, 18, 18), VOLUMES.metal);
    stage.draw(ctx);
  },
});

/** A wedge in stone: its top face slopes down towards the front, so light on a slope is gated. */
export const ramp = defineAsset({
  ...PROP,
  render({ ctx, facing = Math.PI / 2 }) {
    const stage = new Stage(CAMERA.at(PROP.pivot));
    const frame = Frame3.facing(vec3(0, 0, 0), facing).moved(0, -16, 0).profile('side');
    const slope = [{ x: -16, y: 0 }, { x: 16, y: 0 }, { x: -16, y: 26 }];
    stage.object().add(Solid.extrude(frame, slope, 32), VOLUMES.stone);
    stage.draw(ctx);
  },
});

/** A flat star with an outline stroke from the theme: the 2D path, no volume. */
export const outlined = defineAsset({
  width: 64,
  height: 64,
  scale: 2,
  pivot: { x: 32, y: 32 },
  data: { role: 'icon' },
  render({ ctx }) {
    Polygon.star(5, 24, 11, { cx: 32, cy: 32 }).draw(ctx, new ShapeStyle({ fill: RAMPS.accent.base, stroke: STROKES.outline }));
  },
});

/** A floor tile in stone: a base tone, a few seeded flecks, a bevel where it meets another floor. */
const flagstone: ScenePiece = ctx => {
  const stone = ctx.materials.stone;
  if (!stone) throw new Error('flagstone: the catalog gives no material to the role "stone" (defaultMaterials)');
  floorTile(ctx, {
    salt: 0x5ca1e,
    paint(t) {
      t.region.fill(t.c, stone.ramp.base);
      t.inRegion(() => {
        t.c.fillStyle = t.variant === 0 ? stone.ramp.lit : stone.ramp.dark;
        for (const p of t.spread(6 + 3 * t.variant)) t.c.fillRect(p.x, p.y, 2, 1);
      });
      t.bevelEdge({ lit: stone.ramp.lit, dark: stone.ramp.dark, litWidth: 1, darkWidth: 1.4 });
    },
  });
};

/** The fixtures' one-piece scenery catalog: the floor tile, in two variants. */
export const FLOORS: SceneryCatalog = {
  pieces: [{ id: 'flagstone', label: 'Flagstone', group: 'floor', piece: flagstone, connect: 'corners', variants: 2, variantLabels: ['Plain', 'Dark'], roles: ['stone'], priority: 0 }],
  materials: VOLUMES,
  defaultMaterials: { stone: 'stone' },
  grid: SPACE.grid,
  camera: SPACE.camera,
  space: SPACE,
};

/** Every frame of the floor: the 15 corner masks in each variant, one tile each. */
export const floor = defineTileSet({ catalog: FLOORS, piece: 'flagstone' });
