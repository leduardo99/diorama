/**
 * What makes a pixel emissive (VOL-02, D-13, D-28): the emissive map is not drawn, it is derived from the color render by matching colors. A pixel is emissive when
 * its color is within `EMISSIVE_LIMITS.tolerance` per channel of an emissive token of the style lock. The derivation (apps/cli/render/emissive.ts) and the check that
 * keeps shading ramps away from those colors (LT-05, `@diorama/volume/checks`) read the same number from here, so they cannot disagree.
 *
 * The tolerance is Diorama's own convention: it absorbs the rounding of an 8-bit color (one step), and for a translucent pixel the rounding of its premultiplied bytes, which
 * grows as the alpha falls (`emissiveToleranceAt`), and it is small enough that two tokens the eye tells apart do not share it. It is not a safe margin for every lock: a lock may hold two tokens within it of each other (the sample's lock has three such pairs), and then marking one emissive makes its twin a match too, which LT-05 reports when the twin is in a ramp.
 */

/** The numbers a color is matched to an emissive token by. */
export const EMISSIVE_LIMITS = {
  /** The most a channel (0 to 255) of a pixel may differ from the emissive token's for an opaque pixel to be emissive. */
  tolerance: 2,
  /**
   * The least alpha (0 to 255) at which a translucent pixel can be emissive. A canvas stores a translucent pixel premultiplied in 8 bits, so its color is known
   * only to about 255 / alpha per channel: at alpha 24 (9%) the color read back is off by up to 11 steps and the match allows 13, so two colors 27 or more apart
   * never read as the same one. Below this a pixel is the faint tail of a glow, too faint to see, and its color says nothing: it is not emissive, so a neighbouring
   * token is never lit by it.
   */
  minAlpha: 24,
} as const;

/**
 * How far, per channel, a pixel of `alpha` (0 to 255) may be from an emissive token's color. An opaque pixel keeps `EMISSIVE_LIMITS.tolerance`. A translucent pixel
 * (a soft glow drawn as a gradient of the token at low alpha) has its color rounded twice by the canvas, once as premultiplied bytes and once in its alpha, so the
 * color read back is off by up to 255 / alpha, plus a step or two for the browser's own rounding: that, and no more, is allowed. Below `EMISSIVE_LIMITS.minAlpha`
 * nothing is (-1).
 */
export function emissiveToleranceAt(alpha: number): number {
  if (alpha >= 255) return EMISSIVE_LIMITS.tolerance;
  if (alpha < EMISSIVE_LIMITS.minAlpha) return -1;
  return Math.max(EMISSIVE_LIMITS.tolerance, Math.ceil(255 / alpha) + 2);
}

/**
 * Whether two colors, as red, green and blue bytes, are the same emissive color: no channel differs by more than the tolerance at `alpha` (the pixel's, 255 when
 * it is opaque or not a pixel: the exact match that two tokens in a lock are told apart by).
 */
export function isEmissiveMatch(a: readonly [number, number, number], b: readonly [number, number, number], alpha = 255): boolean {
  const tolerance = emissiveToleranceAt(alpha);
  return tolerance >= 0 && Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance && Math.abs(a[2] - b[2]) <= tolerance;
}
