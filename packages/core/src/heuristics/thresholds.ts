/**
 * The numbers the heuristic (A2) checks hold a sheet to (CHK-03, D-08), in one table. Each entry is Diorama's own convention, chosen
 * from what the definitions in the rule's sources say and not taken from them, and each ships at `warn` until the calibration set
 * measures the check (plan 03-36). `text` is the sentence the rule file carries as its `threshold`; a test pins the two together, so
 * a number cannot change in one place only.
 */

/** LT-02, pillow shading: the numbers of `pillowShading` (packages/core/src/heuristics/pillow.ts). */
export const PILLOW_LIMITS = {
  /** A pixel is part of a shape when its alpha is at least this (0 to 255). Soft shadows, drawn at about 0.45 alpha, fall under it. */
  alphaCutoff: 128,
  /** An interior pixel is opaque: at least this alpha. */
  interiorAlpha: 250,
  /** The ink contour and its anti-aliasing: pixels this many art pixels (so this times the sheet's scale image pixels) from the edge are not interior. */
  ringArtPixels: 3,
  /** A region with fewer interior art pixels than this has too little to measure. */
  minInteriorArtPixels: 64,
  /** A region with fewer tones than this has no shading to measure. */
  minTones: 3,
  /** Two lightness values (OKLab L) within one step are one tone. */
  toneStep: 0.03,
  /** A tone is a step that holds at least this share of the interior. */
  toneShare: 0.05,
  /** Flag when lightness rises toward the middle at least this strongly (correlation with the distance to the edge, strictly above). */
  edgeCorrelationMin: 0.6,
  /** ... and follows the lock's light axis no more than this (absolute correlation, strictly below). */
  lightCorrelationMax: 0.3,
  /** ... and a radial fit about the shape's middle explains at least this share of the lightness (and more than a plane does): a band that only edges the shape is not a pillow. */
  radialR2Min: 0.5,
  /** The roles of an atlas (`meta.data.role`) the check leaves out: effects are lit from within and interface art is not lit by the scene, so a glow that is lightest in the middle is not a defect there. */
  skippedRoles: ['vfx', 'ui'],
} as const;

/** One heuristic rule's numbers and the sentence that states them. */
export interface HeuristicThreshold {
  /** The `threshold` field of the rule file. */
  text: string;
}

/** The sentence of LT-02, built from `PILLOW_LIMITS` so the words and the numbers cannot differ. */
export const PILLOW_THRESHOLD_TEXT = `lightness correlates with distance to the edge above ${PILLOW_LIMITS.edgeCorrelationMin} and with the light axis below ${PILLOW_LIMITS.lightCorrelationMax}, and a radial fit explains at least ${PILLOW_LIMITS.radialR2Min} of it, in at least ${PILLOW_LIMITS.minInteriorArtPixels} interior art pixels and ${PILLOW_LIMITS.minTones} tones`;

/** The threshold of every rule a heuristics check enforces, by rule id. Later heuristic checks add their entries here. */
export const HEURISTIC_THRESHOLDS: Readonly<Record<string, HeuristicThreshold>> = {
  'LT-02': { text: PILLOW_THRESHOLD_TEXT },
};
