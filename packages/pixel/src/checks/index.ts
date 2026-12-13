/**
 * The checks of the pixel direction (CHK-02, ARCH-04): pure functions from a drawn sheet, or from the style lock, to located findings,
 * each naming the rules it enforces. The direction registers them (`pixelDirection.checks`); reading the files and printing is apps/cli.
 */

import type { Check } from '@diorama/core/checks';
import { binaryAlpha } from './binary-alpha.js';
import { colorBudget } from './color-budget.js';
import { doubles } from './doubles.js';
import { integerGrid } from './integer-grid.js';
import { jitter } from './jitter.js';
import { loopClosure } from './loop-closure.js';
import { nearDuplicates } from './near-duplicates.js';
import { orphans } from './orphans.js';
import { outlineLight } from './outline-light.js';
import { outlineThickness } from './outline-thickness.js';
import { paletteClosure } from './palette-closure.js';
import { protrusions } from './protrusions.js';
import { rampOrder } from './ramp-order.js';
import { transitionEnds } from './transition-ends.js';
import { tileCoverage } from './tile-coverage.js';
import { tileEdges } from './tile-edges.js';
import { tileWrap } from './tile-wrap.js';

export { binaryAlpha, colorBudget, doubles, integerGrid, jitter, loopClosure, nearDuplicates, orphans, outlineLight, outlineThickness, paletteClosure, protrusions, rampOrder, tileCoverage, tileEdges, tileWrap, transitionEnds };
export { clipsOf, stillOf, type ClipView } from './motion.js';
export { nearDuplicateFindings, nearPairs, type NearPair } from './near-duplicates.js';
export { badRampSteps, rampOrderFindings, type RampStep } from './ramp-order.js';
export { coverageOf } from './tile-coverage.js';
export { mismatchesOf, sameMaterial, type EdgeMismatch } from './tile-edges.js';
export { CLEAR, tokensOfLock, type CellGrid } from './grid.js';
export { seamsOf } from './tile-wrap.js';
export { THRESHOLDS } from './thresholds.js';

/** Every check of the pixel direction, in the order they run. The lock checks run once per project, the sheet checks on each sheet. */
export const pixelChecks: Check[] = [paletteClosure, colorBudget, binaryAlpha, integerGrid, orphans, doubles, protrusions, outlineThickness, outlineLight, rampOrder, nearDuplicates, tileWrap, tileCoverage, tileEdges, loopClosure, transitionEnds, jitter];
