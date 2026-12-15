/**
 * The shape of a check and of what it finds (D-24, CHK-02): types only, so a direction can name the checks it brings
 * while its package imports nothing but `@diorama/core`. A check is a pure function from what a sheet drew to a list of
 * findings, each located (the sheet, the cell, the frame and the pixel) and each citing the rule it enforces.
 *
 * The one value it holds besides types is `LOCK_SHEET`, the sheet name of a finding about the style lock.
 *
 * `Finding` is the type of `findingSchema` in `@diorama/schema`, which the CLI and the viewer read; tests/engine/findings.test.ts
 * proves the two fit each other. Core imports nothing, so the shape is written out here too.
 */

/** The sheet name of a finding about the style lock (a check of `scope: 'lock'`), so an override can target it. */
export const LOCK_SHEET = 'style.lock.json';

/** How a rule is decided: `A1` exact and measured, `A2` measured against a threshold, `J` a judgement for a reviewer. */
export type CheckTier = 'A1' | 'A2' | 'J';

/**
 * One problem a check found, located in the sheet it was found in. A value equal to its threshold passes: a check raises a
 * finding only when the measure is strictly past the limit the rule names.
 */
export interface Finding {
  /** The id of the rule it enforces, as the rules search lists it: `J-01`. */
  rule: string;
  tier: CheckTier;
  /** The sheet, from the project's `sheets/` without the extension: `props/crate`. */
  sheet: string;
  /** The cell's position in the sheet as the atlas lays it out, row after row: `direction * frames + frame`. */
  cell: number;
  /** The column of the cell inside its row: the frame number of the atlas name `<direction>_<frame>`. */
  frame: number;
  /** The pixel, in art pixels from the top left of the cell, whatever scale the sheet was written at. */
  x: number;
  y: number;
  /** What was measured and the limit it was held to, in the unit the rule names. */
  measured: number | string;
  threshold: number | string;
  /** What to change, in one sentence. */
  hint: string;
  /** Set only on a deviation: the style lock override that accepted the finding (D-06). */
  override?: { reason: string };
}

/** A cell of a sheet, in the pixels of the image the check is given. */
export interface CheckCell {
  /** Its position row after row (see `Finding.cell`) and its column in its row (`Finding.frame`). */
  index: number;
  frame: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A map written beside a sheet (`<sheet>.normal.png`, VOL-02): RGBA bytes of the sheet's own size, one pixel to a pixel of its color picture. `convention` is the flag
 * the map carries (`y-up` or `y-down`); the exporter's atlas says it, and a map made outside Diorama is read as `y-up`, the one convention Diorama writes.
 */
export interface CheckMap {
  pixels: Uint8Array;
  convention?: string;
}

/** The maps of a sheet a check may judge; a map the sheet does not have is absent. */
export interface CheckMaps {
  normal?: CheckMap;
}

/** What a check is given: a sheet as the exporter wrote it. */
export interface CheckInput {
  /** The sheet without its extension: `props/crate`. */
  sheet: string;
  width: number;
  height: number;
  /** The whole-number scale the image was written at (the atlas's `meta.scale`); 1 when it was not scaled. A cell's art pixel is `scale` image pixels across. */
  scale: number;
  /** The image as RGBA bytes, row after row. */
  pixels: Uint8Array;
  /** The cells of the sheet in the order the atlas lists them. One cell covering the whole image when the sheet has no atlas. */
  cells: CheckCell[];
  /** The atlas of the sheet, already read through the schema; null for a single image without one. */
  atlas: unknown;
  /** The project's style lock as read from the file. */
  lock: unknown;
  /** The maps written beside the sheet, when it has any. Absent for a sheet with none: a check of a map has nothing to judge then. */
  maps?: CheckMaps;
}

/**
 * Where a check looks: a `sheet` check judges each sheet of a project and runs once per sheet; a `lock` check judges the project's
 * style lock (its ramps and colors) and runs once per project, and reports the sheet `style.lock.json` with the names of the tokens in its hint.
 */
export type CheckScope = 'sheet' | 'lock';

/** A check: which rules it enforces, how it decides them, and the function that finds. */
export interface Check {
  id: string;
  /** The rules it enforces, by id: a check cites at least one. */
  rules: string[];
  tier: CheckTier;
  /** Whether it runs on each sheet or once on the lock. A lock check reads only `input.lock`; its cell, frame, x and y are 0. */
  scope: CheckScope;
  run(input: CheckInput): Finding[];
}
