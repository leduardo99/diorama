/**
 * Reading an exported atlas from disk, checked against the strict schema (`@diorama/schema`). The commands that look at
 * exports (inspect, contact, the proofs in scripts/) read them here, so a file that does not fit says which field and why
 * instead of failing later on a missing property.
 */

import { readFileSync } from 'node:fs';
import { parseAtlas, type AtlasDocument } from '@diorama/schema';

/** The atlas and the file's own words about it, or why it is not one (`lines`, as `<file>: <path>: <hint> [<code>]`). */
export type AtlasFile = { ok: true; atlas: AtlasDocument } | { ok: false; lines: string[] };

/** Checks atlas JSON text that is not on disk (a sheet the exporter just rendered), the way a file is read. `source` names it in messages. */
export function readAtlasText(text: string, source: string): AtlasFile {
  const parsed = parseAtlas(text, source);
  return parsed.ok ? { ok: true, atlas: parsed.value } : { ok: false, lines: parsed.lines };
}

/** Reads and checks the atlas at `file`. Never throws: a file that cannot be read is reported like one that does not fit. */
export function readAtlasFile(file: string): AtlasFile {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return { ok: false, lines: [`${file}: (root): cannot be read (${(error as Error).message}) [schema.not-json]`] };
  }
  const parsed = parseAtlas(text, file);
  return parsed.ok ? { ok: true, atlas: parsed.value } : { ok: false, lines: parsed.lines };
}
