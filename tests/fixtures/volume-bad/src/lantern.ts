/**
 * LT-05, an emissive token in a shading ramp: a lantern, a wooden body with a flat window of the token `glow`. The drawing is right (the glow is one flat fill, as an emissive
 * color must be) and the defect is in the style lock: `glow` is listed in `palette.emissive` and also as the middle step of the ramp `lamp`, so the light of the lock would
 * shade it. Nothing else is wrong with the prop, so the one finding is the lock's, reported under the sheet `style.lock.json`.
 */

import { defineAsset } from '@diorama/core';
import { Polygon, ShapeStyle } from '@diorama/draw';
import { PALETTES, STROKES } from './theme';

/** One prop on a 96 x 96 cell, standing at (48, 72). */
const PROP = { width: 96, height: 96, scale: 2, pivot: { x: 48, y: 72 }, data: { role: 'prop' } } as const;

export const lantern = defineAsset({
  ...PROP,
  render({ ctx }) {
    Polygon.rect(30, 44, { cx: 48, cy: 48, radius: 3 }).draw(ctx, new ShapeStyle({ fill: PALETTES.wood, stroke: STROKES.outline }));
    Polygon.rect(16, 24, { cx: 48, cy: 48, radius: 2 }).draw(ctx, new ShapeStyle({ fill: PALETTES.glow }));
  },
});
