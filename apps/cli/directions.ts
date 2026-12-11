/**
 * The registry of art directions (ARCH-04, D-44): the one place that maps a project's `direction` (its style lock's) to an
 * `ArtDirection`, and an art direction to the backend that draws its sheets. The exporter, `inspect` and `contact` ask here which
 * renderer to use and whether `--trim` applies, so no code outside this file tests whether a project is pixel art, and a fourth
 * direction is one entry here.
 *
 * Static on purpose: the packages are private source, so there is nothing to discover at run time. A direction the lock names that
 * is not in the registry is an error that lists the ones that are.
 *
 * `painted` and `volume` draw in Chromium and have no checks yet; the pixel direction is `@diorama/pixel`'s.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtDirection, ArtDirectionId } from '@diorama/core/direction';
import { pixelDirection } from '@diorama/pixel';
import type { RenderBackend } from './render/backend.js';
import { chromiumBackend } from './render/backends/chromium.js';
import { pixelBackend } from './render/backends/pixel.js';

const painted: ArtDirection = { id: 'painted', backend: 'chromium', checks: [], ruleTags: [], presets: [], trim: true };
const volume: ArtDirection = { id: 'volume', backend: 'chromium', checks: [], ruleTags: [], presets: [], trim: true };

/** Every art direction, by the id a style lock names. */
export const directions: Readonly<Record<ArtDirectionId, ArtDirection>> = { pixel: pixelDirection, painted, volume };

/** The direction of a project with no style lock, and of one whose lock does not say. */
export const DEFAULT_DIRECTION: ArtDirectionId = 'volume';

/** Whether an id is one of the registry's. */
const isKnown = (id: string): id is ArtDirectionId => Object.prototype.hasOwnProperty.call(directions, id);

/**
 * The direction a style lock's text names: the default for no lock or a lock that does not say (`npm run check` reports a lock that
 * is broken), and an Error that lists the known directions for one that names another.
 */
export function directionOfLock(text: string | null): ArtDirection {
  let named: unknown;
  try {
    named = text === null ? undefined : (JSON.parse(text) as { direction?: unknown } | null)?.direction;
  } catch {
    named = undefined;
  }
  if (named === undefined) return directions[DEFAULT_DIRECTION];
  if (typeof named !== 'string' || !isKnown(named)) {
    throw new Error(`style.lock.json: the direction ${JSON.stringify(named)} is not one of the known art directions (${Object.keys(directions).join(', ')}): set "direction" to one of them`);
  }
  return directions[named];
}

/** The direction of the project in a folder, read from its `style.lock.json` (the default without one). */
export function directionOf(project: { dir: string }): ArtDirection {
  const file = join(project.dir, 'style.lock.json');
  return directionOfLock(existsSync(file) ? readFileSync(file, 'utf8') : null);
}

/** A backend and the start timings the exporter prints (0 for one that starts nothing). */
export type DirectionBackend = RenderBackend & { readonly timings: { server: number; browser: number } };

/** The backend that draws a direction's sheets. `serverUrl` is the Chromium backend's dev server (`--server`); the pixel one has none. */
export function backendFor(direction: ArtDirection, options: { rootDir: string; serverUrl?: string }): DirectionBackend {
  return direction.backend === 'pixel' ? pixelBackend({ rootDir: options.rootDir }) : chromiumBackend(options);
}
