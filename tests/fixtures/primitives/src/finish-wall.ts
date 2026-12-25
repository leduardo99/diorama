/**
 * The painted materials of the style lock on three solids: a wall in cut stone, the slab it stands on in cobbles, and a small roof in tiles. The image gate sees
 * the finish of a volume face here: joints, lips and cracks in the steps of a ramp, fixed to the object while it turns to 8 facings.
 */

import { defineAsset } from '@diorama/core';
import { Frame3, Solid, Stage, vec3, type StageDrawOptions, type VolumeStyle } from '@diorama/volume';
import { CAMERA, painted } from './theme';

const CELL = { width: 208, height: 208, scale: 2, directions: 8, pivot: { x: 104, y: 144 }, data: { role: 'prop' } } as const;

/** The wall: 108 long and 32 thick, 58 tall under its gables, which rise 24 more. */
const WALL = { length: 108, thick: 32, height: 58, gable: 24 };
/** The roof on it: how far it reaches past the wall and how thick its tiles lie. */
const ROOF = { over: 7, thick: 5 };

/** One solid of the prop with the material it is painted in. */
export interface PaintedPart {
  name: 'slab' | 'wall' | 'roof';
  solid: Solid;
  style: VolumeStyle;
}

/** The three parts, turned to a facing. */
export function finishWallParts(facing: number): Record<PaintedPart['name'], PaintedPart> {
  const base = Frame3.facing(vec3(0, 0, 0), facing);
  // Wall and roof are profiles seen from the side, extruded along the wall. The roof is the two slopes only, so the gables stay stone.
  const [half, eave] = [WALL.thick / 2, WALL.height - (ROOF.over * WALL.gable) / (WALL.thick / 2)];
  const ridge = WALL.height + WALL.gable;
  const wall = Solid.extrude(base.moved(0, -WALL.length / 2, 6).profile('side'), [
    { x: -half, y: 0 }, { x: half, y: 0 }, { x: half, y: WALL.height }, { x: 0, y: ridge }, { x: -half, y: WALL.height },
  ], WALL.length);
  const [reach, long] = [half + ROOF.over, WALL.length + 2 * ROOF.over];
  const roof = Solid.extrude(base.moved(0, -long / 2, 6).profile('side'), [
    { x: -reach, y: eave }, { x: 0, y: ridge }, { x: reach, y: eave }, { x: reach, y: eave + ROOF.thick }, { x: 0, y: ridge + ROOF.thick + 2 }, { x: -reach, y: eave + ROOF.thick },
  ], long);
  return {
    slab: { name: 'slab', solid: Solid.box(base, 84, 140, 6), style: painted('paving', 'slab') },
    wall: { name: 'wall', solid: wall, style: painted('stone', 'wall') },
    roof: { name: 'roof', solid: roof, style: painted('tiles', 'roof') },
  };
}

/** The prop, with its finish or with the plain steps under it, in any pass. */
export const finishWallAsset = (bare = false, pass?: StageDrawOptions['pass']) => defineAsset({
  ...CELL,
  render({ ctx, facing = Math.PI / 2 }) {
    const { slab, wall, roof } = finishWallParts(facing);
    const style = (part: PaintedPart): VolumeStyle => (bare ? { ...part.style, finish: undefined } : part.style);
    const stage = new Stage(CAMERA.at(CELL.pivot));
    stage.object({ layer: 0 }).add(slab.solid, style(slab));
    stage.object().add(wall.solid, style(wall)).add(roof.solid, style(roof), { on: wall.solid });
    stage.draw(ctx, { pass });
  },
});

export const finishWall = finishWallAsset();
