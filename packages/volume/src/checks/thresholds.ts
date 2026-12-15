/**
 * The numbers the checks of the volume direction hold a lock and a sheet's maps to (RULE-02, D-11), in one table. Each is Diorama's own convention, not taken from a
 * source: a normal map's length tolerance is what 8-bit rounding allows with room to spare, the neutral tolerance is one step of a byte, and the emissive tolerance is
 * the one the emissive map is derived with. They are read from `@diorama/core/measure`, where the measures that use them live, so a check and the measure that explains it
 * cannot differ. `text` is the sentence the rule file carries as its `threshold`; a test pins the two together, so a number cannot change in one place only.
 */

import { EMISSIVE_LIMITS, NEUTRAL_NORMAL_BYTES, NORMAL_LIMITS } from '@diorama/core/measure';

/** LT-05 and LT-06: the numbers of `emissiveInRamp` and `normalMapValid` (packages/volume/src/checks/maps.ts). */
export const MAP_LIMITS = {
  /** LT-05: a ramp step is taken for an emissive token when no channel of its color differs from the token's by more than this (0 to 255). */
  emissiveTolerance: EMISSIVE_LIMITS.tolerance,
  /** LT-06: a decoded normal's length may differ from 1 by at most this. */
  unitTolerance: NORMAL_LIMITS.lengthTolerance,
  /** LT-06: a normal inside the picture has `z` strictly above this (a surface the viewer sees faces the viewer). */
  zMin: 0,
  /** LT-06: a pixel outside the picture is this normal, as bytes. */
  neutral: NEUTRAL_NORMAL_BYTES,
  /** LT-06: ... within this many steps of a byte per channel. */
  neutralTolerance: NORMAL_LIMITS.neutralTolerance,
} as const;

/** One rule's numbers and the sentence that states them. */
export interface VolumeThreshold {
  /** The `threshold` field of the rule file. */
  text: string;
}

/** The sentence of LT-05, built from `MAP_LIMITS` so the words and the numbers cannot differ. */
export const EMISSIVE_THRESHOLD_TEXT = `no step of any ramp is an emissive token or within ${MAP_LIMITS.emissiveTolerance} per channel of one`;

/** The sentence of LT-06. */
export const NORMAL_MAP_THRESHOLD_TEXT = `inside the picture a decoded normal has length 1 within ${MAP_LIMITS.unitTolerance} and z above ${MAP_LIMITS.zMin}; outside it the pixel is ${MAP_LIMITS.neutral.join(',')} within ${MAP_LIMITS.neutralTolerance} per channel; the map says y-up or y-down and has the sheet's size`;

/** The threshold of every rule a volume map check enforces, by rule id. */
export const VOLUME_THRESHOLDS: Readonly<Record<string, VolumeThreshold>> = {
  'LT-05': { text: EMISSIVE_THRESHOLD_TEXT },
  'LT-06': { text: NORMAL_MAP_THRESHOLD_TEXT },
};
