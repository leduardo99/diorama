/**
 * The drawings of the volume-bad fixture: props that break a rule of the knowledge base on purpose, one defect each and nothing else wrong,
 * so a check that finds the defect is held to it (D-06: a bad example is bad by construction). The synthetic bad half of what
 * tests/calibration/volume/real holds the good half of. Every sheet in `sheets/` re-exports one of these and nothing else.
 */

import { defineAsset } from '@diorama/core';
import { Polygon, ShapeStyle } from '@diorama/draw';
import { RAMPS, STROKES } from './theme';

/** One prop on a 96 x 96 cell, standing at (48, 72). */
const PROP = { width: 96, height: 96, scale: 2, pivot: { x: 48, y: 72 }, data: { role: 'prop' } } as const;

/**
 * LT-02, pillow shading: a ball in stone shaded from its outline inward, the darkest tone at the rim and the lightest in the middle,
 * in three nested rings. It goes through `@diorama/draw` directly and not through a volume, so the light of the lock never reaches it:
 * nothing lights one side more than the other, which is the whole defect.
 */
export const pillow = defineAsset({
  ...PROP,
  render({ ctx }) {
    const center = { cx: 48, cy: 48 };
    Polygon.circle(28, center).draw(ctx, new ShapeStyle({ fill: RAMPS.stone.dark, stroke: STROKES.outline }));
    Polygon.circle(20, center).draw(ctx, new ShapeStyle({ fill: RAMPS.stone.base }));
    Polygon.circle(11, center).draw(ctx, new ShapeStyle({ fill: RAMPS.stone.lit }));
  },
});
