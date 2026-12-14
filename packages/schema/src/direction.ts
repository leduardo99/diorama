/**
 * The art directions Diorama had and removed on 2026-12-14, and the one sentence that tells a lock naming one what to write. The
 * style lock schema and the direction registry (apps/cli/direction-registry.ts) both use it, so `check`, `export` and the viewer's
 * server say the same thing whichever meets the lock first.
 */

/** The names a style lock's `direction` may still carry from before the removal. */
export const REMOVED_DIRECTIONS: readonly string[] = ['pixel', 'painted'];

/** Whether a name is one of the removed directions. */
export function isRemovedDirection(name: string): boolean {
  return REMOVED_DIRECTIONS.includes(name);
}

/** What to tell a lock that names a removed direction: that it is gone, that Diorama makes 2.5D assets, and what to write instead. */
export function removedDirectionHint(name: string): string {
  return `the direction ${JSON.stringify(name)} was removed from Diorama on 2026-12-14. Diorama makes 2.5D assets (direction "volume"): set "direction" to "volume"`;
}
