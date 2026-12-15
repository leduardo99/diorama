/**
 * The registry of art directions without the disk (ARCH-04, D-44): a project's `direction` (its style lock's) to an `ArtDirection`,
 * and the direction to the id of the backend that draws it. The exporter and the local server's preview route both ask here, so
 * the server resolves a project's direction by the same rule the exporter does. apps/cli/directions.ts adds the parts that read a
 * project's folder and build a backend.
 *
 * Diorama makes 2.5D assets: one direction, `volume`, drawn by Chromium. The pixel and painted directions were removed on
 * 2026-12-14, and a lock that still names one is refused with a message, never drawn as volume (its assets were written for
 * another renderer and would draw wrong).
 */

import type { ArtDirection, ArtDirectionId } from '@diorama/core/direction';
import { heuristicChecks } from '@diorama/core/heuristics';
import { volumeChecks } from '@diorama/volume/checks';
import { isRemovedDirection, removedDirectionHint } from '@diorama/schema';

/**
 * The checks of volume sheets: the heuristic (A2) ones, which warn until a rule is promoted for the direction (D-08), and the exact (A1) ones of its maps and its lock
 * (LT-05, LT-06).
 */
const volume: ArtDirection = { id: 'volume', backend: 'chromium', checks: [...heuristicChecks, ...volumeChecks], ruleTags: [] };

/** Every art direction, by the id a style lock names. */
export const directions: Readonly<Record<ArtDirectionId, ArtDirection>> = { volume };

/** The direction of a project with no style lock, and of one whose lock does not say. */
export const DEFAULT_DIRECTION: ArtDirectionId = 'volume';

/** Whether an id is one of the registry's. */
const isKnown = (id: string): id is ArtDirectionId => Object.prototype.hasOwnProperty.call(directions, id);

/**
 * The direction a style lock's text names: the default for no lock or a lock that does not say (`npm run check` reports a lock that
 * is broken), and an Error for one that names a removed direction (it says so and says what to write) or any other (it lists the
 * known ones).
 */
export function directionOfLock(text: string | null): ArtDirection {
  let named: unknown;
  try {
    named = text === null ? undefined : (JSON.parse(text) as { direction?: unknown } | null)?.direction;
  } catch {
    named = undefined;
  }
  if (named === undefined) return directions[DEFAULT_DIRECTION];
  if (typeof named === 'string' && isRemovedDirection(named)) throw new Error(`style.lock.json: ${removedDirectionHint(named)}`);
  if (typeof named !== 'string' || !isKnown(named)) {
    throw new Error(`style.lock.json: the direction ${JSON.stringify(named)} is not one of the known art directions (${Object.keys(directions).join(', ')}): set "direction" to one of them`);
  }
  return directions[named];
}
