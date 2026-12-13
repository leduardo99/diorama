/**
 * The one dither (PIX-02, D-13): an ordered dither with the integer 4x4 Bayer matrix of `@diorama/core/noise` (the one definition of it
 * in the repository), between two colors that are neighbours on one ramp of the style lock, inside a region that is named. It is how a
 * pixel asset makes a soft step from one shade to the next with no blend: every pixel is one of the two tokens, and the pattern is the
 * same on every run because it depends on the pixel's own coordinates and nothing else.
 *
 * The level is a whole number from 0 to 16: at 0 the region is all `tokenA`, at 16 all `tokenB`, and at 8 half of each in a regular
 * checker. A pixel takes `tokenB` where `level` is greater than the matrix entry at `(x & 3, y & 3)`, in the coordinates of the buffer, so
 * the pattern of two tiles of one set meets across their edge when the tile's side is a multiple of 4.
 */

import { BAYER_4X4_LEVELS } from '@diorama/core/noise';
import { IndexedBuffer } from './buffer.js';
import type { Palette } from './palette.js';

/** The highest level: every pixel of the region takes the second token. */
export const DITHER_LEVELS = 16;

/** Where a dither paints: a rectangle `[x, x + w)` by `[y, y + h)` of the buffer, or a mask buffer of the same size whose pixels that are not clear are in the region. */
export type DitherRegion = { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | IndexedBuffer;

const whole = (argument: string, value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`pixel: dither: ${argument} must be a whole number, got ${String(value)}`);
  return value;
};

/**
 * Whether two tokens are neighbours on a ramp of the lock, in either order. A token that is the same as the other is not a dither, and
 * tokens of two ramps (or two steps apart) are not neighbours: a dither between them would be a jump, not a soft step.
 */
function adjacentOnARamp(ramps: Readonly<Record<string, readonly string[]>>, a: string, b: string): boolean {
  return Object.values(ramps).some((ramp) => ramp.some((token, step) => (token === a && ramp[step + 1] === b) || (token === b && ramp[step + 1] === a)));
}

/**
 * Paints `region` of `buffer` with `tokenA` and `tokenB` in the ordered pattern of `level` (see the file's header). The two tokens must be
 * adjacent steps of one ramp of `ramps` (the lock's `palette.ramps`): anything else, a level that is not a whole number from 0 to 16, or
 * a mask of another size is an Error that says what to change, and nothing is drawn. A region that reaches past the buffer is clipped.
 */
export function dither(buffer: IndexedBuffer, palette: Palette, ramps: Readonly<Record<string, readonly string[]>>, region: DitherRegion, tokenA: string, tokenB: string, level: number): void {
  whole('level', level);
  if (level < 0 || level > DITHER_LEVELS) throw new Error(`pixel: dither: level is a whole number from 0 to ${DITHER_LEVELS}, got ${level}: 0 is all of ${tokenA}, ${DITHER_LEVELS} is all of ${tokenB}`);
  const a = palette.index(tokenA);
  const b = palette.index(tokenB);
  if (!adjacentOnARamp(ramps, tokenA, tokenB)) {
    const ramp = Object.entries(ramps).find(([, tokens]) => tokens.includes(tokenA) || tokens.includes(tokenB));
    const near = ramp ? ` ("${ramp[0]}" runs ${ramp[1].join(', ')})` : '';
    throw new Error(`pixel: dither: "${tokenA}" and "${tokenB}" are not next to each other on one ramp of the style lock${near}: dither between two neighbouring steps, so the pattern is a soft step and not a jump`);
  }
  let inside: (x: number, y: number) => boolean;
  let x0: number;
  let y0: number;
  let x1: number;
  let y1: number;
  if (region instanceof IndexedBuffer) {
    if (region.width !== buffer.width || region.height !== buffer.height) throw new Error(`pixel: dither: the region mask is ${region.width}x${region.height} and the buffer is ${buffer.width}x${buffer.height}: a mask covers the whole buffer`);
    [x0, y0, x1, y1] = [0, 0, buffer.width, buffer.height];
    inside = (x, y) => region.data[y * region.width + x] !== 0;
  } else {
    if (typeof region !== 'object' || region === null) throw new Error('pixel: dither: region is a rectangle { x, y, w, h } or a mask buffer');
    const [x, y, w, h] = [whole('region.x', region.x), whole('region.y', region.y), whole('region.w', region.w), whole('region.h', region.h)];
    if (w < 0 || h < 0) throw new Error(`pixel: dither: the region's w and h are 0 or more, got ${w} and ${h}`);
    [x0, y0, x1, y1] = [Math.max(x, 0), Math.max(y, 0), Math.min(x + w, buffer.width), Math.min(y + h, buffer.height)];
    inside = () => true;
  }
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!inside(x, y)) continue;
      buffer.data[y * buffer.width + x] = level > BAYER_4X4_LEVELS[y & 3][x & 3] ? b : a;
    }
  }
}
