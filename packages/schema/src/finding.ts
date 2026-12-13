/**
 * What a check finds (CHK-01, D-24): every check of every art direction reports the same located finding, so the command line,
 * the viewer and a later MCP server read one shape. A finding names the rule it enforces, where it is (sheet, cell, frame and
 * pixel), what was measured and the limit it was held to, and what to change.
 *
 * Numbering. `cell` is the position of the cell in the sheet as the atlas lays it out, row after row: with 4 frames across and
 * the third direction, the second frame is cell `2 * 4 + 1 = 9`. `frame` is the column inside its row (the frame number of the
 * atlas name `<direction>_<frame>`). `x` and `y` count art pixels from the top left of the cell, whatever scale the sheet was
 * written at. All four are whole numbers from 0, so a located finding always points at a pixel.
 *
 * A value equal to its threshold passes: a finding is raised only when the measure is strictly past the limit in the direction
 * the rule names. `measured` and `threshold` are compared as float64 without rounding; the text of a command rounds to 4
 * decimals, `--json` prints them whole.
 *
 * A finding that a style lock override accepts is a deviation: it carries `override: { reason }` and is listed apart, never
 * counted as a failure. An open finding has no `override`.
 */

import { z } from 'zod';
import { ruleIdSchema } from './rule.js';
import { validate, type SchemaResult } from './issues.js';

const str = z.string().min(1);
const whole = z.number().int().min(0);
const measure = z.union([z.number().refine(Number.isFinite, 'a finite number'), str]);

/** One problem a check found, located in its sheet. */
export const findingSchema = z.strictObject({
  /** The id of the rule it enforces, as `rules search` lists it. */
  rule: ruleIdSchema,
  tier: z.enum(['A1', 'A2', 'J']),
  /** The sheet, from the project's `sheets/` without the extension: `props/crate`. */
  sheet: str,
  cell: whole,
  frame: whole,
  x: whole,
  y: whole,
  /** What was measured and the limit it was held to, in the unit the rule names. */
  measured: measure,
  threshold: measure,
  /** What to change, in one sentence. */
  hint: str,
  /** Present only on a deviation: the lock override that accepted the finding and its reason (D-06). */
  override: z.strictObject({ reason: str }).optional(),
});

/** A finding as a check returns it. */
export type FindingData = z.infer<typeof findingSchema>;

/** What `check` and `export` report for a project: the open findings, and the deviations its lock declares. */
export const findingsReportSchema = z
  .strictObject({
    version: z.literal(1),
    project: str,
    findings: z.array(findingSchema),
    deviations: z.array(findingSchema),
  })
  .superRefine((report, ctx) => {
    report.findings.forEach((finding, i) => {
      if (finding.override !== undefined) ctx.addIssue({ code: 'custom', path: ['findings', i, 'override'], message: 'an open finding has no override: a finding an override accepts is listed under deviations' });
    });
    report.deviations.forEach((finding, i) => {
      if (finding.override === undefined) ctx.addIssue({ code: 'custom', path: ['deviations', i, 'override'], message: 'a deviation records the override that accepted it: set override.reason' });
    });
  });

/** A findings report. */
export type FindingsReport = z.infer<typeof findingsReportSchema>;

/** Checks a value (already parsed JSON) against the findings report schema. */
export function validateFindingsReport(value: unknown): SchemaResult<FindingsReport> {
  return validate(value, findingsReportSchema);
}
