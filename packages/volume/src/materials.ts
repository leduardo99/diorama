/**
 * The volume materials of a project, read from its style lock (D-36, D-20). A material is a ramp, a surface pattern and a brush; `materialStyle` turns its name into
 * the `VolumeStyle` a solid is painted with, and `outlineOf` reads the one outline weight the whole set shares. A theme calls both on its lock and assets name
 * materials, so no asset writes a color, a line width or a stone size of its own.
 */

import { listBrushes } from '@diorama/draw';
import { FINISH_SCALE } from './finish.js';
import { listSurfacePatterns } from './patterns.js';
import { rampSteps, shadeRampOf, type VolumeStyle } from './volume.js';

/** What `materialStyle` and `outlineOf` need of a style lock: a JSON import of `style.lock.json` fits it. */
export interface MaterialLock {
  palette: { tokens: Record<string, string>; ramps: Record<string, readonly string[]> };
  outline: { mode: string; token?: string; weight?: number };
  scale?: { character?: number };
  materials?: Record<string, { ramp: string; pattern: string; brush: string; scale?: number }>;
}

/** What a part says of itself when it takes a material. */
export interface MaterialOptions {
  /** Which stones, tiles or boards: the asset's seed and the part's name (`'gate:wall'`). Parts that share it and their height have courses that meet. Default: the material's name. */
  seed?: number | string;
  /** Quarter turns of the pattern on the faces, or `'chart'` (see `SurfaceFinish.turn`). */
  turn?: number | 'chart';
}

/** The outline of a lock, as the engine draws it. */
export interface LockOutline {
  /** The lock's `outline.weight`, px at camera scale 1; undefined when it has none. */
  weight?: number;
  /** The color of a `single` outline; undefined for the others. */
  color?: string;
  /** The `contour` of the project's `Camera`: the lock's weight and color, `false` for the mode `none`, or undefined to leave it to the theme (no weight, or a color per material). */
  contour?: { width: number; color: string } | false;
}

/** The height of a character in metres: a pattern is drawn in metres, so the lock's `scale.character` says how large a metre is. */
const CHARACTER_METRES = 1.7;
/** The width of the lines inside a surface, as a share of the outline's. */
const INNER_LINE = 0.5;
/** The outline of a part when the lock gives no weight: the engine's default stroke. */
const DEFAULT_WEIGHT = 1;

/** The outline of the lock: its weight, its color, and the contour to give the project's camera. A theme writes `contour: outlineOf(lock).contour ?? CONTOUR`. */
export function outlineOf(lock: Pick<MaterialLock, 'outline' | 'palette'>): LockOutline {
  const { mode, token, weight } = lock.outline;
  const color = mode === 'single' && token !== undefined ? lock.palette.tokens[token] : undefined;
  const contour = mode === 'none' ? false : weight !== undefined && color !== undefined ? { width: weight, color } : undefined;
  return { weight, color, contour };
}

/**
 * The style of a material of the lock: its faces take the step of its ramp that the light picks and are painted with its pattern (`VolumeStyle.finish`), its
 * parts are lined with the lock's outline. With a ramp of 4 or 5 steps the faces keep to the inner ones, so a face in shadow still has a darker step for its joints and
 * a lit one, with 5, a lighter step for its lips. Throws, naming the material, for a material the lock does not have and for a ramp, a pattern or a brush that does not exist.
 */
export function materialStyle(lock: MaterialLock, name: string, options: MaterialOptions = {}): VolumeStyle {
  const materials = lock.materials ?? {};
  if (!Object.hasOwn(materials, name)) throw new Error(`materialStyle: the style lock has no material "${name}". Its materials: ${Object.keys(materials).join(', ') || 'none'}.`);
  const material = materials[name];
  const refuse = (field: string, value: string, known: string[]): never => {
    throw new Error(`materialStyle: the material "${name}" names the ${field} "${value}", which does not exist. Use one of ${known.join(', ')}.`);
  };
  if (!Object.hasOwn(lock.palette.ramps, material.ramp)) refuse('ramp', material.ramp, Object.keys(lock.palette.ramps));
  if (!listSurfacePatterns().includes(material.pattern)) refuse('pattern', material.pattern, listSurfacePatterns());
  if (!listBrushes().includes(material.brush)) refuse('brush', material.brush, listBrushes());
  const colors = lock.palette.ramps[material.ramp].map(token => lock.palette.tokens[token] ?? refuse('token', token, Object.keys(lock.palette.tokens)));

  const steps = rampSteps(shadeRampOf(colors));
  const first = steps.length > 3 ? 1 : 0;
  const { weight, color } = outlineOf(lock);
  const width = weight ?? DEFAULT_WEIGHT;
  const drawn = lock.outline.mode !== 'none';
  return {
    ramp: first ? shadeRampOf(steps.slice(1, 4)) : shadeRampOf(steps),
    stroke: drawn ? { width, color: color ?? steps[0], renderer: 'clean', join: 'round' } : undefined,
    edge: { width: width * INNER_LINE, color: steps[0], renderer: 'clean', join: 'round' },
    finish: {
      pattern: material.pattern,
      brush: material.brush,
      ramp: steps,
      first,
      scale: (lock.scale?.character ? lock.scale.character / CHARACTER_METRES : FINISH_SCALE) * (material.scale ?? 1),
      line: width * INNER_LINE,
      seed: options.seed ?? name,
      turn: options.turn,
    },
  };
}
