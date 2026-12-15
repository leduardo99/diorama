/**
 * The small kit of the lit fixture, one of each kind of sheet an engine helper makes: a character (src/figure.ts), a scenery kit of a floor, a prop and a decal, a scene
 * of them, and an effect. None of these sheets draws with a stage by hand: the helpers do, and each follows the pass of the render, so with `maps` on in the lock every
 * one exports a real normal map (tests/cli/atlas-maps.test.ts reads them). Neutral on purpose: clay, a grey ground and nothing that looks like anything.
 */

import { Polygon } from '@diorama/draw';
import {
  Decal, Frame3, Round, defineEffect, defineSceneAsset, defineSpace, defineTileSet, floorTile, vec3,
  type EffectCatalog, type EffectPiece, type SceneData, type SceneryCatalog, type ScenePiece,
} from '@diorama/volume';
import { CAMERA, PALETTES, VOLUMES } from './theme';

/** A small grid: a character 32 world units tall, so the cells and the sheets stay light. */
export const SPACE = defineSpace({ camera: CAMERA, character: 32 });

/** A flat floor tile in clay: a plain fill of its region, which a map leaves neutral (a floor has no relief to light). */
const slab: ScenePiece = ctx => {
  const clay = ctx.materials.clay;
  floorTile(ctx, { salt: 0x11, paint: t => t.region.fill(t.c, clay.ramp.base) });
};

/** A ball of clay standing on the floor: a round volume, so its normals turn across it. */
const boulder: ScenePiece = ctx => {
  ctx.object.add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 6), ctx.yaw), 6, 6, 6), ctx.materials.clay);
};

/** A disc lying on the floor: a decal has the normal of the floor it lies on. */
const disc: ScenePiece = ctx => {
  ctx.object.add(Decal.onFace(ctx.frame, 'top', vec3(0, 0, 0), Polygon.circle(9)), { fill: PALETTES.wood });
};

export const KIT: SceneryCatalog = {
  pieces: [
    { id: 'slab', label: 'Slab', group: 'floor', piece: slab, connect: 'corners', roles: ['clay'], priority: 0 },
    { id: 'boulder', label: 'Boulder', group: 'prop', piece: boulder, connect: 'none', roles: ['clay'] },
    { id: 'disc', label: 'Disc', group: 'decal', piece: disc, connect: 'none', roles: [] },
  ],
  materials: VOLUMES,
  defaultMaterials: { clay: 'clay' },
  grid: SPACE.grid,
  camera: SPACE.camera,
  space: SPACE,
};

export const slabSheet = defineTileSet({ catalog: KIT, piece: 'slab' });
export const boulderSheet = defineTileSet({ catalog: KIT, piece: 'boulder' });
export const discSheet = defineTileSet({ catalog: KIT, piece: 'disc' });

/** Two by two cells: the floor everywhere, and in the first cell a boulder standing on a disc wider than it, so the pieces hide each other (the ball hides the disc's middle). */
const SCENE: SceneData = {
  cols: 2,
  rows: 2,
  floor: [['slab', 'slab'], ['slab', 'slab']],
  walls: [[null, null, null], [null, null, null], [null, null, null]],
  props: [{ piece: 'disc', col: 0, row: 0 }, { piece: 'boulder', col: 0, row: 0 }],
};

export const yardSheet = defineSceneAsset({ catalog: KIT, scene: SCENE, margin: 16, scale: 2 });

/** A swelling ball that stays still: two frames of one round volume. */
const pulse: EffectPiece = ctx => {
  const r = 5 + 4 * ctx.t;
  ctx.object.add(Round.ellipsoid(Frame3.facing(vec3(0, 0, r), ctx.yaw), r, r, r), ctx.materials.clay);
};

export const EFFECTS: EffectCatalog = {
  effects: [{ id: 'pulse', label: 'Pulse', kind: 'burst', piece: pulse, frames: 2, size: 12, roles: ['clay'] }],
  materials: VOLUMES,
  defaultMaterials: { clay: 'clay' },
  camera: SPACE.camera,
  space: SPACE,
};

export const pulseSheet = defineEffect({ catalog: EFFECTS, effect: 'pulse' });
