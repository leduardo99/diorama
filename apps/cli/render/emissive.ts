/**
 * The emissive map of a sheet (VOL-02, D-13, D-28): derived from the color render by matching colors, so it is the same on every backend and the agent draws nothing for it.
 * A pixel is emissive when its color is within `EMISSIVE_LIMITS.tolerance` per channel of a token the style lock lists in `palette.emissive` (more for a translucent pixel, whose color the canvas rounds, `emissiveToleranceAt`; none below `EMISSIVE_LIMITS.minAlpha`); it keeps its color and the color
 * render's alpha, and every other pixel is transparent black. A pixel the color render does not draw (alpha 0) emits nothing, so the map stays inside the picture's mask.
 *
 * The input is RGBA with straight (un-premultiplied) color, as the canvas reads it back for a PNG; a premultiplied buffer would darken every partly covered pixel out of its token.
 * Pure, with no clock and no random: the same picture and tokens give the same map.
 */

import { parseColor } from '@diorama/core/color';
import { isEmissiveMatch } from '@diorama/core/measure';

/**
 * The emissive map of `rgba`, `width` by `height`, for the emissive tokens `emissiveHexes` (`#rrggbb`, the colors of `palette.emissive`'s tokens in the lock). A size that is not
 * the picture's, or a color that is not `#rrggbb`, is an Error with a message.
 */
export function deriveEmissive(rgba: ArrayLike<number>, width: number, height: number, emissiveHexes: readonly string[]): Uint8Array {
  if (rgba.length !== width * height * 4) throw new Error(`emissive: the picture has ${rgba.length / 4} pixels but ${width}x${height} is ${width * height}: a map has the size of its sheet`);
  const tokens = emissiveHexes.map((hex): [number, number, number] => {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`emissive: "${hex}" is not a color written #rrggbb: an emissive token's color is one of the lock's`);
    const { r, g, b } = parseColor(hex);
    return [r, g, b];
  });
  const out = new Uint8Array(rgba.length);
  if (tokens.length === 0) return out;
  for (let i = 0; i < width * height; i++) {
    const at = i * 4;
    const alpha = rgba[at + 3];
    if (alpha === 0) continue;
    const pixel: [number, number, number] = [rgba[at], rgba[at + 1], rgba[at + 2]];
    if (!tokens.some(token => isEmissiveMatch(pixel, token, alpha))) continue;
    out[at] = pixel[0];
    out[at + 1] = pixel[1];
    out[at + 2] = pixel[2];
    out[at + 3] = alpha;
  }
  return out;
}
