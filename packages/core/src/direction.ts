/**
 * The art direction a project works in (ARCH-04, D-44): the one place that says which renderer draws its sheets, which checks
 * judge them, which rules apply and which presets start it. A direction is data plus the checks it brings, held in a registry
 * (apps/cli/directions.ts) and chosen by the style lock's `direction`, so no code outside the registry asks "is this pixel art?".
 *
 * Types only: `@diorama/pixel` implements this interface and imports nothing but `@diorama/core`.
 */

import type { Check } from './checks.js';

/** The directions a style lock may name (`direction` in `style.lock.json`). */
export type ArtDirectionId = 'pixel' | 'painted' | 'volume';

/** Which renderer draws a direction's sheets: `pixel` in a worker with no browser, `chromium` in the page. */
export type BackendId = 'pixel' | 'chromium';

/** What a direction is: its id, its renderer, its checks, the rule tags that apply to it and the presets that start it. */
export interface ArtDirection {
  id: ArtDirectionId;
  backend: BackendId;
  /** The checks that judge a sheet of this direction; empty until the plans that write them. */
  checks: Check[];
  /** The tags of the rules that apply, for the rules search. */
  ruleTags: string[];
  /** The ids of the size presets (`templates/presets/`) a new project of this direction starts from. */
  presets: string[];
  /** Whether `--trim` applies to its sheets: a pixel sheet keeps its cells whole so an engine can slice them alike. */
  trim: boolean;
}
