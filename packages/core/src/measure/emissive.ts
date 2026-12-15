/**
 * What makes a pixel emissive (VOL-02, D-13, D-28): the emissive map is not drawn, it is derived from the color render by matching colors. A pixel is emissive when
 * its color is within `EMISSIVE_LIMITS.tolerance` per channel of an emissive token of the style lock. The derivation (apps/cli/render/emissive.ts) and the check that
 * keeps shading ramps away from those colors (LT-05, `@diorama/volume/checks`) read the same number from here, so they cannot disagree.
 *
 * The tolerance is Diorama's own convention: it absorbs the rounding of an 8-bit color (one step) and of un-premultiplying a pixel with partial alpha, and it is small
 * enough that two tokens the eye tells apart do not share it. It is not a safe margin for every lock: a lock may hold two tokens within it of each other (the sample's lock has three such pairs), and then marking one emissive makes its twin a match too, which LT-05 reports when the twin is in a ramp.
 */

/** The numbers a color is matched to an emissive token by. */
export const EMISSIVE_LIMITS = {
  /** The most a channel (0 to 255) of a pixel may differ from the emissive token's for the pixel to be emissive. */
  tolerance: 2,
} as const;

/** Whether two colors, as red, green and blue bytes, are the same emissive color: no channel differs by more than `EMISSIVE_LIMITS.tolerance`. */
export function isEmissiveMatch(a: readonly [number, number, number], b: readonly [number, number, number]): boolean {
  return Math.abs(a[0] - b[0]) <= EMISSIVE_LIMITS.tolerance && Math.abs(a[1] - b[1]) <= EMISSIVE_LIMITS.tolerance && Math.abs(a[2] - b[2]) <= EMISSIVE_LIMITS.tolerance;
}
