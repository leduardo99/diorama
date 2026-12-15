/**
 * `@diorama/core/heuristics`: the heuristic (A2) checks of volume sheets (CHK-03). Each reads a sheet as RGBA through `@diorama/core/measure`,
 * names the rule it enforces and carries its numbers in `HEURISTIC_THRESHOLDS`. The registry's volume entry lists `heuristicChecks`.
 */

import type { Check } from '../checks.js';
import { pillowShading } from './pillow.js';

export { pillowShading, pillowFindings, isPillow, lightAxisOf, DEFAULT_LIGHT_DIRECTION, type PillowMeasure } from './pillow.js';
export { HEURISTIC_THRESHOLDS, PILLOW_LIMITS, PILLOW_THRESHOLD_TEXT, type HeuristicThreshold } from './thresholds.js';

/** Every heuristic check, in the order `check` runs them. */
export const heuristicChecks: readonly Check[] = [pillowShading];
