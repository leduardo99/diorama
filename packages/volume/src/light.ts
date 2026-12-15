/**
 * The light of a volume project, read from its style lock (VOL-01, D-26): the lock's `light` says where the light comes from
 * (one of eight sides of the screen, or a vector) and how high it stands and how much of it reaches a face turned away
 * (`elevation`, `ambient`). `cameraLightOf` turns that into the light the camera shades with, so a project never writes an
 * azimuth of its own and the lock's names mean the same thing to the camera and to the check that reads the lock (LT-02
 * reads the same table).
 *
 * The 8-way names are sides of the screen, the compass of the picture: `nw` lights the upper left of every form. The table is
 * `lightAxisOf` of `@diorama/core/heuristics`, the one copy; `lightStepOf` reads it as a step of -1, 0 or 1 towards the light.
 */

import { lightAxisOf } from '@diorama/core/heuristics';
import type { LightOptions } from './camera.js';

/** What `cameraLightOf` needs of a style lock: a JSON import of `style.lock.json` fits it. A lock without a light has the light `sw`, the lower left. */
export interface LightSource {
  light?: {
    direction?: string;
    vector?: readonly number[];
    elevation?: number;
    ambient?: number;
  };
}

/** The elevation a lock without one lights from, in degrees: the default of the lock's `light.elevation`. */
export const DEFAULT_ELEVATION = 45;
/** The ambient light a lock without one gives, 0 to 1: the default of the lock's `light.ambient`. */
export const DEFAULT_AMBIENT = 0.35;

/**
 * The side of the screen the lock's light comes from, as a step `[dx, dy]` of -1, 0 or 1 towards it (x to the right, y down the screen):
 * `nw` is `[-1, -1]`. A vector counts as the nearest of the eight (a component under about two fifths of the other is 0).
 */
export function lightStepOf(lock: LightSource | undefined): readonly [number, number] {
  const [x, y] = lightAxisOf(lock);
  const snap = (v: number) => (Math.abs(v) < 0.38 ? 0 : Math.sign(v));
  return [snap(x) + 0, snap(y) + 0];
}

/**
 * The light of the camera for a lock: `azimuth` is the screen angle of the lock's direction, 0 = from the right, 90 = from the
 * bottom of the screen (the camera side), 180 = from the left, 270 = from the top (a vector gives its own angle, not the nearest
 * of eight); `elevation` and `ambient` are the lock's, or 45 and 0.35. The elevation of a vector is not read from its z: a
 * lock that wants another height says `elevation`. An elevation or an ambient outside its range is clamped (the schema refuses it).
 */
export function cameraLightOf(lock: LightSource | undefined): Required<LightOptions> {
  const [x, y] = lightAxisOf(lock);
  const azimuth = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const light = lock?.light;
  const elevation = typeof light?.elevation === 'number' && Number.isFinite(light.elevation) ? light.elevation : DEFAULT_ELEVATION;
  const ambient = typeof light?.ambient === 'number' && Number.isFinite(light.ambient) ? light.ambient : DEFAULT_AMBIENT;
  return {
    azimuth: Math.round(azimuth * 1e6) / 1e6,
    elevation: Math.max(0, Math.min(90, elevation)),
    ambient: Math.max(0, Math.min(1, ambient)),
  };
}
