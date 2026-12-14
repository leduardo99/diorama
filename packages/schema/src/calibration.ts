/**
 * The labels of a calibration set (D-06, D-07, D-27): `tests/calibration/<direction>/real/labels.json` says, for every image of a
 * folder, whether an honest artist would ship it (`good`) or not (`bad`, with the defect), which finish it belongs to, and where it
 * comes from. Checks are measured against these labels (precision and recall per finish), so a wrong label skews a check; the maintainer
 * labels the real art at a checkpoint.
 *
 * Strict, like every schema of this package: an unknown field is an error and each problem is `{ code, path, hint }`. What a schema
 * cannot see (the image exists, the pack is listed in LICENCES.md, the size caps) is the test `tests/engine/calibration-labels.test.ts`.
 */

import { z } from 'zod';
import { validate, parseJson, type ParsedJson, type SchemaResult } from './issues.js';

const str = z.string().min(1);

/** The content licences a stored calibration image may carry: only art anyone may redistribute (D-36, D-27). Art from a commercial game is never stored, whatever its licence. */
export const CALIBRATION_LICENCES = ['CC0-1.0', 'public-domain'] as const;

/** The finishes of the one 2.5D direction (D-41): forms shaded from the lock's light, or flat inked pieces. */
export const CALIBRATION_FINISHES = ['volume', 'cutout'] as const;

/** What an image is for: checking a check against honest or flawed art (`calibration`), a side-by-side review picture (`reference`), or both. */
export const CALIBRATION_USES = ['calibration', 'reference'] as const;

/** One labelled image. */
const item = z
  .strictObject({
    /** The image, relative to the folder of the labels file. */
    file: str.regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.png$/, 'a plain file name ending in .png, with no folder'),
    label: z.enum(['good', 'bad']),
    /** What is wrong with a `bad` image, for example "pillow-shading" or "broken-ink-line"; absent on a `good` one. */
    defect: str.optional(),
    finish: z.enum(CALIBRATION_FINISHES),
    /** The page the pack was downloaded from. */
    source: z.url(),
    author: str,
    /** An SPDX-style id of the content licence; the test holds it to `CALIBRATION_LICENCES`. */
    licence: str,
    /** The pack the image belongs to, as named in tests/calibration/LICENCES.md. */
    pack: str.optional(),
    use: z.array(z.enum(CALIBRATION_USES)).min(1),
  })
  .superRefine((entry, ctx) => {
    if (entry.label === 'bad' && entry.defect === undefined) ctx.addIssue({ code: 'custom', path: ['defect'], message: 'a bad image names its defect: set defect, for example "banding"' });
    if (entry.label === 'good' && entry.defect !== undefined) ctx.addIssue({ code: 'custom', path: ['defect'], message: 'a good image has no defect: remove defect, or label the image "bad"' });
  });

/** A labels file. */
export const calibrationLabelsSchema = z.strictObject({
  version: z.literal(1),
  items: z.array(item),
});

/** A labels file as it reads. */
export type CalibrationLabels = z.infer<typeof calibrationLabelsSchema>;

/** One labelled image as it reads. */
export type CalibrationItem = CalibrationLabels['items'][number];

/** Checks a value (already parsed JSON) against the labels schema. */
export function validateCalibrationLabels(value: unknown): SchemaResult<CalibrationLabels> {
  return validate(value, calibrationLabelsSchema);
}

/** Reads the text of a labels file; `source` names the file in the lines to print. Never throws. */
export function parseCalibrationLabels(text: string, source = 'labels.json'): ParsedJson<CalibrationLabels> {
  return parseJson(text, calibrationLabelsSchema, source);
}
