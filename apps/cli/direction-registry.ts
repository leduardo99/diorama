/**
 * The registry of art directions without the disk (ARCH-04, D-44): a project's `direction` (its style lock's) to an `ArtDirection`,
 * and the direction to the id of the backend that draws it. The exporter and the local server's preview route both ask here, so the
 * server tells a pixel project from a painted one by the same rule the exporter does. apps/cli/directions.ts adds the parts that
 * read a project's folder and build a backend.
 */

import type { ArtDirection, ArtDirectionId } from '@diorama/core/direction';
import { pixelDirection } from '@diorama/pixel';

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
