/**
 * The shape of a check and of what it finds (D-24, CHK-02): types only, so a direction can name the checks it brings
 * while its package imports nothing but `@diorama/core`. A check is a pure function from what a sheet drew to a list of
 * findings, each located (the sheet, the cell, the frame and the pixel) and each citing the rule it enforces.
 *
 * No check exists yet: plan 02-08 and the plans after it write them. What is fixed here is the report they all share.
 */

/** How a rule is decided: `A1` exact and measured, `A2` measured against a threshold, `J` a judgement for a reviewer. */
export type CheckTier = 'A1' | 'A2' | 'J';

/** One problem a check found, located in the sheet it was found in. */
export interface Finding {
  /** The id of the rule it enforces, as the rules search lists it. */
  rule: string;
  tier: CheckTier;
  /** The sheet, from the project's `sheets/` without the extension: `props/crate`. */
  sheet: string;
  /** The cell of the sheet: its frame name in the atlas, such as `frame_0` or `SW_3`. */
  cell: string;
  frame: number;
  /** The pixel, from the top left of the cell. */
  x: number;
  y: number;
  /** What was measured and the limit it was held to, in the unit the rule names. */
  measured: number | string;
  threshold: number | string;
  /** What to change, in one sentence. */
  hint: string;
  /** The style lock override that would accept this finding (`field` and what it takes), when one exists. */
  override?: string;
}

/** What a check is given: a sheet as the exporter wrote it. A later plan adds what the pixel checks need. */
export interface CheckInput {
  sheet: string;
  width: number;
  height: number;
  /** The image as RGBA bytes, row after row. */
  pixels: Uint8Array;
  /** The atlas of the sheet, already read through the schema; null for a single image without one. */
  atlas: unknown;
  /** The project's style lock as read from the file. */
  lock: unknown;
}

/** A check: which rules it enforces, how it decides them, and the function that finds. */
export interface Check {
  id: string;
  /** The rules it enforces, by id: a check cites at least one. */
  rules: string[];
  tier: CheckTier;
  run(input: CheckInput): Finding[];
}
