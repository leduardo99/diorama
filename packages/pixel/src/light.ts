/**
 * The light of a pixel project (D-10, D-11): the lock's `light` is one of eight directions or a vector, and the pixel helpers that
 * look at it (the selective outline, shading by normal) see only one of the eight. The direction names the side the light comes
 * from, so `nw` lights the north and west sides of a shape.
 *
 * The screen has x to the right and y down, so a direction is a step `(dx, dy)` of -1, 0 or 1 TOWARD the light: `nw` is `(-1, -1)`.
 */

/** The eight directions a light can come from. */
export type Direction8 = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

/**
 * What the lock's `light` holds: `direction` (one of eight) or `vector` (x to the right, y down the screen, z up, pointing toward
 * the light). A JSON import of `style.lock.json` fits it.
 */
export interface LightSource {
  direction?: string;
  vector?: readonly number[];
}

/** The direction names, clockwise from north. */
export const DIRECTIONS_8: readonly Direction8[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

const STEPS: Record<Direction8, readonly [number, number]> = {
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
  nw: [-1, -1],
};

/**
 * The step `[dx, dy]` toward the light, each -1, 0 or 1. A vector is reduced to the nearest of the eight by integer comparison of its
 * x and y: a component under two fifths of the other (about 22 degrees) counts as zero, and a tie goes to the axis. A vector with no
 * x and no y points straight at the viewer and has no side, so it is an Error that asks for a direction.
 */
export function lightStep(light: LightSource | undefined): readonly [number, number] {
  if (!light || typeof light !== 'object') throw new Error('pixel: the style lock has no light: set light to { "direction": "nw" } (one of n, ne, e, se, s, sw, w, nw)');
  if (light.direction !== undefined) {
    const step = Object.hasOwn(STEPS, light.direction) ? STEPS[light.direction as Direction8] : undefined;
    if (!step) throw new Error(`pixel: light.direction "${light.direction}" is not one of ${DIRECTIONS_8.join(', ')}`);
    return step;
  }
  const vector = light.vector;
  if (!Array.isArray(vector) || vector.length < 2 || !vector.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new Error('pixel: light needs a direction (n, ne, e, se, s, sw, w, nw) or a vector of numbers [x, y, z]');
  }
  const ax = Math.abs(vector[0]);
  const ay = Math.abs(vector[1]);
  if (ax === 0 && ay === 0) throw new Error('pixel: a light vector with x and y at 0 points straight at the viewer and lights no side: use a direction such as "nw"');
  if (ay * 5 <= ax * 2) return [Math.sign(vector[0]) + 0, 0];
  if (ax * 5 <= ay * 2) return [0, Math.sign(vector[1]) + 0];
  return [Math.sign(vector[0]) + 0, Math.sign(vector[1]) + 0];
}
