/**
 * The pixel art direction (ARCH-04, D-44): what the registry of apps/cli/directions.ts holds for `direction: "pixel"`. Its sheets
 * are drawn by the pixel backend with no browser, they keep their cells whole (no `--trim`), and the size presets start a project.
 * Its checks are the exact ones of `./checks/`: PX-01 to PX-04, the exact pixel rules.
 */

import type { ArtDirection } from '@diorama/core/direction';
import { pixelChecks } from './checks/index.js';

/** The pixel art direction. */
export const pixelDirection: ArtDirection = {
  id: 'pixel',
  backend: 'pixel',
  checks: pixelChecks,
  ruleTags: ['pixel'],
  presets: ['pixel-16', 'pixel-32', 'pixel-48'],
  trim: false,
};
