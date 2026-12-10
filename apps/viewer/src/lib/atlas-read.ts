/**
 * How the viewer reads an exported atlas: through `@diorama/schema`, like every other JSON Diorama reads
 * (docs/ARCHITECTURE.md, "Reading JSON"). A malformed atlas on disk becomes an error that names the file, the field and
 * the fix (`<file>: <path>: <hint> [<code>]`) instead of a Details window that plays wrong frames or throws deep inside a
 * component. Pure, so node tests reach it.
 */

import { parseAtlas } from '@diorama/schema';
import type { Atlas } from './atlas';

/** The atlas in `text`, checked; throws an Error whose message lists every problem, one per line. */
export function readAtlasText(text: string, source: string): Atlas {
  const result = parseAtlas(text, source);
  if (!result.ok) throw new Error(result.lines.join('\n'));
  return result.value as Atlas;
}
