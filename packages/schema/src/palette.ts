/**
 * What `npm run palette -- import <file> --json` prints (D-05): the colors of an imported palette, the ramps proposed for them
 * and the notes on what does not close. It is a report to read and confirm, never a lock; `--write` is what puts it in a
 * project's lock. Strict, like every schema of this package, so a reader of the report knows its shape.
 */

import { z } from 'zod';
import { validate, type SchemaResult } from './issues.js';

const str = z.string().min(1);
const color = z.string().regex(/^#[0-9a-f]{6}$/, 'a lowercase #rrggbb color such as "#b88d6e"');

/** What does not close in a proposal: equal lightness (CL-02), near-duplicates (CL-04) and a ramp too short or too long. */
export const paletteNoteSchema = z.strictObject({
  kind: z.enum(['equal-lightness', 'near-duplicate', 'ramp-length']),
  /** The colors the note is about. */
  colors: z.array(color),
  /** The ramp an `equal-lightness` or `ramp-length` note is about. */
  ramp: str.optional(),
  /** How far apart (OKLab) the two colors of a `near-duplicate` note are. */
  distance: z.number().optional(),
  /** The importer's English sentence: for the command's text and for a reader with no sentence of its own for the note. */
  detail: str,
});

/** The import report: every color once, in the order of the file; the ramps proposed, each dark to light; the notes. */
export const paletteImportSchema = z.strictObject({
  colors: z.array(color),
  ramps: z.array(z.strictObject({ name: str, tokens: z.array(color) })),
  notes: z.array(paletteNoteSchema),
});

/** An import report as the command prints it. */
export type PaletteImport = z.infer<typeof paletteImportSchema>;
export type PaletteNote = z.infer<typeof paletteNoteSchema>;

/** Checks a value (already parsed JSON) against the import report schema. */
export function validatePaletteImport(value: unknown): SchemaResult<PaletteImport> {
  return validate(value, paletteImportSchema);
}
