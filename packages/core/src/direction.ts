/**
 * The art direction a project works in (ARCH-04, D-44): the one place that says which renderer draws its sheets, which checks
 * judge them and which rules apply. A direction is data plus the checks it brings, held in a registry (apps/cli/direction-registry.ts)
 * and chosen by the style lock's `direction`, so no code outside the registry asks which direction a project is. Diorama has one
 * direction today, `volume`; the type and the registry stay so that a later direction is one more entry, not a rewrite.
 *
 * Types only.
 */

import type { Check } from './checks.js';

/** The directions a style lock may name (`direction` in `style.lock.json`). */
export type ArtDirectionId = 'volume';

/** Which renderer draws a direction's sheets: `chromium`, in the page. */
export type BackendId = 'chromium';

/** What a direction is: its id, its renderer, its checks and the rule tags that apply to it. */
export interface ArtDirection {
  id: ArtDirectionId;
  backend: BackendId;
  /** The checks that judge a sheet of this direction; empty until the plans that write them. */
  checks: Check[];
  /** The tags of the rules that apply, for the rules search. */
  ruleTags: string[];
}
