/**
 * The checks of the pixel direction (CHK-02, ARCH-04): pure functions from a drawn sheet to located findings, each naming the
 * rules it enforces. The direction registers them (`pixelDirection.checks`); reading the files and printing is apps/cli.
 */

import type { Check } from '@diorama/core/checks';
import { binaryAlpha } from './binary-alpha.js';
import { colorBudget } from './color-budget.js';
import { integerGrid } from './integer-grid.js';
import { paletteClosure } from './palette-closure.js';

export { binaryAlpha, colorBudget, integerGrid, paletteClosure };

/** Every check of the pixel direction, in the order they run. */
export const pixelChecks: Check[] = [paletteClosure, colorBudget, binaryAlpha, integerGrid];
