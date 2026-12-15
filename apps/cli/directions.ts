/**
 * The registry of art directions (ARCH-04, D-44): the one place that maps a project's `direction` (its style lock's) to an
 * `ArtDirection`, and an art direction to the backend that draws its sheets. The exporter, `inspect` and `contact` ask here which
 * renderer to use and whether `--trim` applies, so no code outside this file tests a project's direction, and a new direction is
 * one entry here.
 *
 * Static on purpose: the packages are private source, so there is nothing to discover at run time. A direction the lock names that
 * is not in the registry is an error that lists the ones that are.
 *
 * `volume` draws in Chromium and has no checks yet. The Chromium backend is loaded when something first asks it for a version or a
 * session, not when this file is: a command that never renders (`check` on sheets the render cache holds, `inspect`) loads no
 * Playwright and no Vite (REND-07).
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtDirection } from '@diorama/core/direction';
import { directionOfLock } from './direction-registry.js';
import type { RenderBackend } from './render/backend.js';
import type { ChromiumBackend } from './render/backends/chromium.js';

export { DEFAULT_DIRECTION, directionOfLock, directions } from './direction-registry.js';

/** The direction of the project in a folder, read from its `style.lock.json` (the default without one). */
export function directionOf(project: { dir: string }): ArtDirection {
  const file = join(project.dir, 'style.lock.json');
  return directionOfLock(existsSync(file) ? readFileSync(file, 'utf8') : null);
}

/** A backend and the start timings the exporter prints (0 for one that starts nothing). */
export type DirectionBackend = RenderBackend & { readonly timings: { server: number; browser: number } };

/**
 * The backend that draws a direction's sheets: Chromium, the only one. `serverUrl` is ignored (`--server`): the export has no dev
 * server. It is made at once and loads its code on the first call that needs it; `timings` reads the real backend's, once there is one.
 */
export function backendFor(_direction: ArtDirection, options: { rootDir: string; serverUrl?: string }): DirectionBackend {
  let loaded: Promise<ChromiumBackend> | undefined;
  let made: ChromiumBackend | undefined;
  const real = () => (loaded ??= import('./render/backends/chromium.js').then((module) => (made = module.chromiumBackend(options))));
  return {
    id: 'chromium',
    timings: {
      get server() { return made?.timings.server ?? 0; },
      get browser() { return made?.timings.browser ?? 0; },
    },
    version: async () => (await real()).version(),
    open: async (project) => (await real()).open(project),
    // Nothing to stop when nothing was ever asked of it.
    close: async () => { if (loaded) await (await loaded).close(); },
  };
}
