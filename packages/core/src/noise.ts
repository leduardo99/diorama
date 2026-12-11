/**
 * Diorama - Core Noise Utilities
 *
 * A seeded wrapper around simplex-noise (wobbly outlines and displacement in `@diorama/draw`)
 * and the Bayer matrix used by the 'dither' antialiasing mode of assets.
 */

import { createNoise2D as baseCreateNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { createRng } from './random.js';

export type { NoiseFunction2D };

/**
 * Creates a simplex noise function of x and y from a seed.
 * Returns values roughly in range [-1, 1].
 *
 * The seed is required and throws when it is missing: without one simplex-noise draws from `Math.random`, and the same
 * source would draw other pixels on every export.
 */
export function createNoise2D(seed: number | string): NoiseFunction2D {
  if (seed === undefined || seed === null) {
    throw new Error('createNoise2D needs a seed: pass a number or a string, as createRng does.');
  }
  const rng = createRng(seed);
  return baseCreateNoise2D(rng.random);
}

/**
 * The 4x4 Bayer threshold matrix as integer levels 0..15, the one definition of it in the repository. The export runner
 * pages import it through `BAYER_4X4`.
 */
export const BAYER_4X4_LEVELS: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** The 4x4 Bayer threshold matrix, normalized to (0, 1), used for ordered dithering. */
export const BAYER_4X4: number[][] = BAYER_4X4_LEVELS.map(row => row.map(v => (v + 0.5) / 16));
