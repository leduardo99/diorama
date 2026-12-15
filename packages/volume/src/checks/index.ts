/**
 * `@diorama/volume/checks`: the checks of the volume direction that judge maps (VOL-02, RULE-02). LT-05 judges the style lock (an emissive token is in no shading ramp) and
 * LT-06 judges a sheet's normal map (unit length, z above 0, neutral outside the picture). Each is exact (A1), so a finding fails `check`; each ships with its rule in
 * `rules/` and its numbers in `MAP_LIMITS`. The registry's volume entry lists `volumeChecks` after the heuristic ones.
 */

import type { Check } from '@diorama/core/checks';
import { emissiveInRamp, normalMapValid } from './maps.js';

export { emissiveInRamp, normalMapValid, emissiveRampFindings, normalMapFindings } from './maps.js';
export { MAP_LIMITS, VOLUME_THRESHOLDS, EMISSIVE_THRESHOLD_TEXT, NORMAL_MAP_THRESHOLD_TEXT, type VolumeThreshold } from './thresholds.js';

/** Every volume map check, in the order `check` runs them. */
export const volumeChecks: readonly Check[] = [emissiveInRamp, normalMapValid];
