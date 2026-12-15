/**
 * Theme of the volume-bad fixture: the colors of style.lock.json (the one place a color is written) and the one stroke its drawings
 * use. The structure is the one every project has (PALETTES -> RAMPS -> STROKES); the materials and the camera are left out, because
 * the props here are drawn without them on purpose (see pillow.ts and lantern.ts).
 */

import { tokensOf } from '@diorama/core';
import { StrokeStyle } from '@diorama/draw';
import lock from '../style.lock.json' with { type: 'json' };

/** Named colors, read from the project's style lock. */
export const PALETTES = tokensOf(lock);

/** Three tones per material, dark to light. */
export const RAMPS = {
  stone: { lit: PALETTES.stoneLit, base: PALETTES.stone, dark: PALETTES.stoneDark },
};

/** Line weights in logical px. */
export const STROKES = {
  outline: new StrokeStyle({ width: 1.25, color: PALETTES.ink, renderer: 'ribbon', join: 'round' }),
};
