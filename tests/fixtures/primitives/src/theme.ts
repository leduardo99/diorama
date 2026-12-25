/**
 * Project theme: line weights, the camera and the materials, built on the colors of style.lock.json (the one place a color is
 * written). Asset files compose these tokens; they never write raw hex colors or stroke settings.
 *
 * The values are a neutral start (muted materials, one warm accent, a 3/4 view from above lit from
 * the lower left). Make them the project's own (the diorama-style skill says how), keep the structure:
 * PALETTES -> RAMPS -> STROKES -> CONTOUR and CAMERA -> VOLUMES, and SHAPE_STYLES for flat marks.
 */

import { tokensOf } from '@diorama/core';
import { ShapeStyle, StrokeStyle, alpha, lerpColor } from '@diorama/draw';
import { Camera, cameraLightOf, materialStyle, outlineOf, type VolumeStyle } from '@diorama/volume';
import lock from '../style.lock.json' with { type: 'json' };

/**
 * Named colors, read from the project's style lock (style.lock.json): the values live there, and a name that is not in the lock
 * is an error. Each material has a lit, a base and a dark step that differ clearly in value.
 */
export const PALETTES = tokensOf(lock);

/** Three tones per material: faces and round parts pick one from the light they receive. */
export const RAMPS = {
  cloth: { lit: PALETTES.clothLit, base: PALETTES.cloth, dark: PALETTES.clothDark },
  skin: { lit: PALETTES.skinLit, base: PALETTES.skin, dark: PALETTES.skinDark },
  wood: { lit: PALETTES.woodLit, base: PALETTES.wood, dark: PALETTES.woodDark },
  stone: { lit: PALETTES.stoneLit, base: PALETTES.stone, dark: PALETTES.stoneDark },
  metal: { lit: PALETTES.metalLit, base: PALETTES.metal, dark: PALETTES.metalDark },
  accent: { lit: PALETTES.accentLit, base: PALETTES.accent, dark: PALETTES.accentDark },
};

/** Line weights in logical px (the export doubles them at scale 2). */
export const STROKES = {
  // Around a flat piece (an effect's shape, a HUD frame).
  outline: new StrokeStyle({ width: 2.2, color: PALETTES.ink, renderer: 'ribbon', join: 'round' }),
  // Inside a piece, and the base of the inner lines of VOLUMES.
  detail: new StrokeStyle({ width: 1.1, color: PALETTES.ink, renderer: 'ribbon', join: 'round' }),
};

/** Glows and soft shadows: the `shadow` of a style, or the color of a contact shadow on the floor. */
export const GLOWS = {
  accent: { color: alpha(PALETTES.accent, 0.85), x: 0, y: 0, blur: 8 },
  ground: alpha(PALETTES.ink, 0.45),
};

/** Flat marks drawn with `@diorama/draw`: decals on volumes, contact shadows under props. */
export const SHAPE_STYLES = {
  /** Contact shadow on the floor under props (groundShadow shapes). */
  groundShadow: new ShapeStyle({ fill: GLOWS.ground }),
  /** A mark carved into a surface: a dark fill with a pale lip. */
  carve: new ShapeStyle({
    fill: alpha(PALETTES.ink, 0.32),
    stroke: STROKES.detail.with({ color: alpha(PALETTES.white, 0.3), width: 0.6 }),
  }),
};

/**
 * Line hierarchy of every volume asset: one ink contour around each object (heavy, outside) and
 * lines between parts in a darker shade of each material (see VOLUMES), so inner details separate
 * without turning into black wires. Its width is the lock's `outline.weight`; keep it heavier than the inner lines.
 */
export const CONTOUR = outlineOf(lock).contour ?? { width: 1.25, color: PALETTES.ink };

/**
 * The 2.5D view shared by every asset of the project (props, scenery, effects, characters): one
 * tilt, height boost, light and contour make them all match. Place it per asset with
 * `CAMERA.at(origin)`; never create a camera inside an asset.
 */
export const CAMERA = new Camera({ tilt: 48, heightBoost: 1.2, light: cameraLightOf(lock), contour: CONTOUR });

/** Line between parts: a darker shade of the material itself (selective outline), thinner than the contour. */
const inner = (ramp: { dark: string }, width = 0.9) => STROKES.detail.with({ color: lerpColor(ramp.dark, PALETTES.ink, 0.6), width });
/** Thin line at the creases of faceted solids. */
const edge = STROKES.detail.with({ color: alpha(PALETTES.ink, 0.45), width: 0.8 });

/**
 * Materials of volume assets: a ramp, the inner line, the crease edge and optional form shading
 * (`form`: `highlight: false` for matte cloth, a stronger highlight for metal). See the quality bar
 * of the diorama-volume skill. Add a material by adding a key here (every entry is checked against
 * VolumeStyle); never a second VOLUMES-like export.
 */
export const VOLUMES = {
  // Matte cloth: no highlight, a wider core shadow.
  cloth: { ramp: RAMPS.cloth, stroke: inner(RAMPS.cloth, 1), edge, form: { highlight: false, core: { ratio: 0.36, min: 1.2, max: 4 } } },
  skin: { ramp: RAMPS.skin, stroke: inner(RAMPS.skin, 0.8), edge },
  wood: { ramp: RAMPS.wood, stroke: inner(RAMPS.wood, 1), edge },
  stone: { ramp: RAMPS.stone, stroke: inner(RAMPS.stone, 1), edge },
  metal: { ramp: RAMPS.metal, stroke: inner(RAMPS.metal), edge: inner(RAMPS.metal, 0.6), form: { highlight: { ratio: 0.2, min: 0.6, max: 1.6 } } },
  // The accent as a material: a gem, a flame, a status light, a selected slot. Glows take GLOWS.accent as their shadow.
  accent: { ramp: RAMPS.accent, stroke: inner(RAMPS.accent, 0.8), edge: inner(RAMPS.accent, 0.6), form: { highlight: { ratio: 0.2, min: 0.6, max: 1.6 } } },
} satisfies Record<string, VolumeStyle>;

/**
 * The painted materials of the lock (`materials` in style.lock.json): a wall in cut stone, a floor in cobbles, a roof in tiles. `part` names the part, so two parts of
 * one material do not show the same stones.
 */
export const painted = (material: keyof typeof lock.materials, part: string): VolumeStyle => materialStyle(lock, material, { seed: part });
