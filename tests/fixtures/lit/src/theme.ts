/**
 * Theme of the lit fixture: the colors of style.lock.json (the one place a color is written), the camera and two materials. The lock opts in to normal and emissive
 * maps (`maps`) and lists `glow` as emissive, so the sheets of this project export their maps and the Phaser bench lights them (atlas contract 3). `glow` is in no ramp:
 * an emissive color is drawn flat, and the lock's light would shade it otherwise (LT-05).
 */

import { tokensOf } from '@diorama/core';
import { StrokeStyle, lerpColor } from '@diorama/draw';
import { Camera, cameraLightOf, type VolumeStyle } from '@diorama/volume';
import lock from '../style.lock.json' with { type: 'json' };

/** Named colors, read from the project's style lock. */
export const PALETTES = tokensOf(lock);

/** Three tones per material, dark to light. The clay's steps are close in value: the light of the lock shades it a little and the light of the game does the rest. */
export const RAMPS = {
  clay: { lit: PALETTES.clayLit, base: PALETTES.clay, dark: PALETTES.clayDark },
  wood: { lit: PALETTES.woodLit, base: PALETTES.wood, dark: PALETTES.woodDark },
};

/** The inner line of a material. */
const detail = new StrokeStyle({ width: 1.1, color: PALETTES.ink, renderer: 'ribbon', join: 'round' });

/** The one ink contour around each object. */
export const CONTOUR = { width: 1.25, color: PALETTES.ink };

/** The view shared by every asset of the project. */
export const CAMERA = new Camera({ tilt: 48, heightBoost: 1.2, light: cameraLightOf(lock), contour: CONTOUR });

const inner = (ramp: { dark: string }, width = 0.9) => detail.with({ color: lerpColor(ramp.dark, PALETTES.ink, 0.6), width });

/** Materials of volume assets. */
export const VOLUMES = {
  clay: { ramp: RAMPS.clay, stroke: inner(RAMPS.clay), edge: inner(RAMPS.clay, 0.6), form: { highlight: false } },
  wood: { ramp: RAMPS.wood, stroke: inner(RAMPS.wood, 1), edge: inner(RAMPS.wood, 0.6) },
} satisfies Record<string, VolumeStyle>;
