/**
 * The check runner (CHK-01, CHK-02, D-22, ARCH-04): turns a sheet the exporter drew into the input of the checks of the project's
 * art direction, runs them, and sorts the findings into open ones and deviations the style lock declares.
 *
 * Which checks run is the direction's (`directions[...].checks`, apps/cli/directions.ts): this file never asks what the direction
 * is for that, and a direction with no checks renders nothing here. Volume has the heuristic (A2) checks, so `check` on a volume
 * project renders its sheets (from the render cache when nothing changed). Export judges each sheet it draws (not one served from the
 * render cache, which would put the cost of measuring on the warm re-export) and prints the findings with exit 0; `check` exits 1 on any open A1 finding, on an A2 finding of a rule promoted for the project's
 * direction (D-08) and, with `--strict`, on any open A2 finding: an A2 finding is a warning until one of those.
 *
 * A deviation (D-06) is an entry of the lock's `overrides` whose `field` is `rule:<ID>`, whose `target` names the sheet (its id or
 * a glob) and whose `reason` says something. An override of any other field (`outline`) changes how a sheet is drawn and exempts no rule.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ArtDirection, ArtDirectionId } from '@diorama/core/direction';
import { LOCK_SHEET, type CheckCell, type CheckInput, type Finding } from '@diorama/core/checks';
import { findingsReportSchema, jsonValueSchema, parseJson, type AtlasDocument, type FindingsReport, type Rule } from '@diorama/schema';
import { readAtlasFile } from './atlas-file.js';
import { decodePng, declaredPngSize, type Decoded } from './png.js';
import { directionOf } from './directions.js';
import { directions } from './direction-registry.js';
import { listSheets, type ProjectRef } from './project.js';
import { SheetError } from './render/backend.js';
import { openProjectRenderer } from './render/project-sheets.js';
import type { RenderedSheet } from './render/render-sheet.js';
import { targetMatches } from './targets.js';

/** What a project's checks found. */
export interface ProjectFindings {
  /** Open findings: the lock's first (sheet `style.lock.json`), then the sheets' in sheet order then cell order. */
  findings: Finding[];
  /** Findings a lock override accepted, each with its reason. */
  deviations: Finding[];
  /** Sheets that could not be drawn, so could not be judged. */
  errors: { sheet: string; message: string }[];
}

/** The style lock of a project as the file holds it, or null when it has none or cannot be read as JSON (`check`'s layout rule says why). */
export function readLockFile(projectDir: string): unknown {
  const file = join(projectDir, 'style.lock.json');
  if (!existsSync(file)) return null;
  const parsed = parseJson(readFileSync(file, 'utf8'), jsonValueSchema, 'style.lock.json');
  return parsed.ok ? parsed.value : null;
}

/** `frame_3` is frame 3 of the one direction; `SW_3` is frame 3 of a direction row. The frame is the last number of the name. */
const frameOf = (name: string, fallback: number): number => {
  const match = /(\d+)$/.exec(name);
  return match ? Number(match[1]) : fallback;
};

/** The cells of a decoded sheet: the frames of its atlas in the order it lists them (position row by row), or the whole image when it has none. */
function cellsOf(atlas: AtlasDocument | null, width: number, height: number): CheckCell[] {
  if (atlas === null) return [{ index: 0, frame: 0, x: 0, y: 0, width, height }];
  return Object.entries(atlas.frames).map(([name, frame], index) => ({ index, frame: frameOf(name, index), x: frame.x, y: frame.y, width: frame.width, height: frame.height }));
}

/** The pixels of a decoded PNG as RGBA bytes: a type 2 file (no alpha channel) has every pixel opaque. */
function rgbaOf(decoded: Decoded): Uint8Array {
  if (decoded.channels === 4) return decoded.pixels;
  const out = new Uint8Array(decoded.width * decoded.height * 4);
  for (let i = 0; i < decoded.width * decoded.height; i++) {
    out[i * 4] = decoded.pixels[i * decoded.channels];
    out[i * 4 + 1] = decoded.pixels[i * decoded.channels + 1];
    out[i * 4 + 2] = decoded.pixels[i * decoded.channels + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * What a check is given for a sheet: the decoded image, the cells, the atlas and the lock.
 * The scale is the atlas's `meta.scale`; an image with no atlas is read at scale 1.
 */
export function checkInputOf(sheet: string, png: Uint8Array, atlas: AtlasDocument | null, lock: unknown): CheckInput {
  const decoded = decodePng(Buffer.from(png));
  const scale = atlas && typeof atlas.meta.scale === 'number' && Number.isFinite(atlas.meta.scale) && atlas.meta.scale > 0 ? atlas.meta.scale : 1;
  return {
    sheet,
    width: decoded.width,
    height: decoded.height,
    scale,
    pixels: rgbaOf(decoded),
    cells: cellsOf(atlas, decoded.width, decoded.height),
    atlas,
    lock,
  };
}

/**
 * Splits findings into open ones and deviations. An override matches when its field is `rule:<ID>` of the finding's rule, its
 * target names the sheet and its reason is not blank; a blank reason accepts nothing, so there is no way to deviate without one.
 */
export function matchOverrides(findings: readonly Finding[], lock: unknown): { open: Finding[]; deviations: Finding[] } {
  const overrides = lock !== null && typeof lock === 'object' && Array.isArray((lock as { overrides?: unknown }).overrides) ? ((lock as { overrides: unknown[] }).overrides) : [];
  const usable = overrides.flatMap(entry => {
    if (entry === null || typeof entry !== 'object') return [];
    const { target, field, reason } = entry as Record<string, unknown>;
    return typeof target === 'string' && typeof field === 'string' && typeof reason === 'string' && reason.trim() !== '' ? [{ target, field, reason: reason.trim() }] : [];
  });
  const open: Finding[] = [];
  const deviations: Finding[] = [];
  for (const finding of findings) {
    const accepted = usable.find(entry => entry.field === `rule:${finding.rule}` && targetMatches(entry.target, finding.sheet));
    if (accepted) deviations.push({ ...finding, override: { reason: accepted.reason } });
    else open.push(finding);
  }
  return { open, deviations };
}

/**
 * Whether a heuristic (A2) rule is promoted for a direction (D-08): its record says so, which it does only after the calibration set measured the check
 * and the maintainer approved. A rule that is not there (a finding that cites a rule no file holds), or has no promotion, is not promoted: it warns.
 */
export function isPromoted(rule: Pick<Rule, 'promotion'> | undefined, direction: ArtDirectionId): boolean {
  return rule?.promotion?.[direction]?.status === 'promoted';
}

/**
 * What an open finding does to `check`: an exact (A1) finding fails; a heuristic (A2) finding is a warning, and fails when its rule is promoted for
 * the project's direction or when `check` runs with `--strict` (a warning with no override, with a reason, is not accepted). Only an open finding is
 * asked: an override has already moved the finding to the deviations.
 */
export function verdictOf(finding: Pick<Finding, 'tier'>, rule: Pick<Rule, 'promotion'> | undefined, direction: ArtDirectionId, strict: boolean): 'fail' | 'warn' {
  if (finding.tier === 'A1') return 'fail';
  if (finding.tier === 'A2') return strict || isPromoted(rule, direction) ? 'fail' : 'warn';
  return 'warn';
}

/** The checks of a direction that judge one sheet at a time; the others (`scope: 'lock'`) judge the style lock once per project. */
const sheetChecksOf = (direction: ArtDirection) => direction.checks.filter(check => check.scope === 'sheet');

/**
 * Runs the lock checks (`scope: 'lock'`) of the direction a lock names, once: the same direction that draws the project's sheets, read from the
 * lock's own `direction` field, so a lock alone is judged without a project around it. A lock that
 * names no direction of the registry, or is not an object, has nothing to judge here (the layout rules say what is wrong with it). The
 * findings are not yet split into open ones and deviations: `matchOverrides` does that, by the sheet `style.lock.json`.
 */
export function runLockChecks(lock: unknown): Finding[] {
  if (lock === null || typeof lock !== 'object') return [];
  const id = (lock as { direction?: unknown }).direction;
  if (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(directions, id)) return [];
  const direction = directions[id as keyof typeof directions];
  const input: CheckInput = { sheet: LOCK_SHEET, width: 0, height: 0, scale: 1, pixels: new Uint8Array(0), cells: [], atlas: null, lock };
  return direction.checks.filter(check => check.scope === 'lock').flatMap(check => check.run(input));
}

/** Runs the checks of a direction on one drawn sheet. A sheet whose image cannot be read as a PNG is a `SheetError`. */
export function judgeSheet(direction: ArtDirection, sheet: string, rendered: RenderedSheet, lock: unknown): Finding[] {
  if (direction.checks.length === 0) return [];
  if (rendered.format !== 'png') return [];
  let input: CheckInput;
  try {
    input = checkInputOf(sheet, rendered.pages[0], rendered.atlas, lock);
  } catch (err) {
    throw new SheetError(`${sheet}: the checks cannot read the image: ${(err as Error).message}`);
  }
  return sheetChecksOf(direction).flatMap(check => check.run(input));
}

/**
 * Judges every sheet of a project, or the given ones (ids such as `props/crate`). Sheets are drawn the way the export draws
 * them, from the project's render cache when nothing changed. A direction with no checks renders nothing.
 */
export async function runChecks(ref: ProjectRef, rootDir: string, only?: string[]): Promise<ProjectFindings> {
  const direction = directionOf(ref);
  const result: ProjectFindings = { findings: [], deviations: [], errors: [] };
  if (direction.checks.length === 0) return result;
  const lock = readLockFile(ref.dir);
  // The lock's own checks run once per project, so a check of one sheet (`only`) leaves them out.
  if (only === undefined) {
    const split = matchOverrides(runLockChecks(lock), lock);
    result.findings.push(...split.open);
    result.deviations.push(...split.deviations);
  }
  const sheets = only ?? listSheets(ref.dir);
  const renderer = await openProjectRenderer(ref, rootDir);
  try {
    for (const sheet of sheets) {
      try {
        const rendered = await renderer.render(`${sheet}.ts`);
        const split = matchOverrides(judgeSheet(direction, sheet, rendered, lock), lock);
        result.findings.push(...split.open);
        result.deviations.push(...split.deviations);
      } catch (err) {
        if (!(err instanceof SheetError)) throw err;
        result.errors.push({ sheet, message: err.message });
      }
    }
  } finally {
    await renderer.close();
  }
  return result;
}

/** An image given to `check --image` is refused above this many pixels (4096 x 4096), judged from its header before anything is inflated (T-02-29). */
export const MAX_IMAGE_PIXELS = 1 << 24;

/** ... and above this many bytes on disk. */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

/** Why an image or its atlas cannot be judged: a message for the person who gave it, never a stack. */
export class ImageCheckError extends Error {}

/** The bytes of a PNG file made outside Diorama, refused with a message when it is too large, is not a PNG, or declares more pixels than may be read: judged from the header before anything is inflated. */
function readOutsidePng(path: string, label: string): { bytes: Buffer; width: number; height: number } {
  let size: number;
  try {
    const info = statSync(path);
    if (!info.isFile()) throw new ImageCheckError(`${path} is not a file.`);
    size = info.size;
  } catch (err) {
    if (err instanceof ImageCheckError) throw err;
    throw new ImageCheckError(`${path} cannot be read: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? 'no such file' : (err as Error).message}.`);
  }
  if (size > MAX_IMAGE_BYTES) throw new ImageCheckError(`${label} is ${size} bytes: images of more than ${MAX_IMAGE_BYTES} bytes are not read.`);
  const bytes = readFileSync(path);
  const declared = declaredPngSize(bytes);
  if (declared === null || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new ImageCheckError(`${label} is not a PNG file.`);
  if (declared.width * declared.height > MAX_IMAGE_PIXELS) throw new ImageCheckError(`${label} is ${declared.width}x${declared.height}: images of more than ${MAX_IMAGE_PIXELS} pixels are not read.`);
  return { bytes, width: declared.width, height: declared.height };
}

/**
 * Judges a PNG made outside Diorama against a project's lock (`check --image`, CHK-02): the checks of the direction run on it exactly
 * as on a sheet the exporter wrote, with the image's file name as the sheet. With `atlasPath` its cells and scale are the atlas's;
 * without one it is a single cell at scale 1. With `normalPath` the normal map made for it is judged too (LT-06): it is read like the image
 * (header first, the same limits), must have the image's size, and is read as `y-up`, the one convention Diorama writes. A file that is not a PNG,
 * is too large or cannot be decoded is an `ImageCheckError`, never a crash: the input is as untrusted as a swatch file.
 */
export function judgeImageFile(direction: ArtDirection, imagePath: string, atlasPath: string | undefined, lock: unknown, normalPath?: string): { sheet: string; findings: Finding[]; deviations: Finding[] } {
  const sheet = basename(imagePath);
  const image = readOutsidePng(imagePath, sheet);
  let normal: { bytes: Buffer; width: number; height: number } | undefined;
  if (normalPath !== undefined) {
    const name = basename(normalPath);
    normal = readOutsidePng(normalPath, name);
    if (normal.width !== image.width || normal.height !== image.height) {
      throw new ImageCheckError(`${name} is ${normal.width}x${normal.height} but ${sheet} is ${image.width}x${image.height}: a normal map has the size of its sheet.`);
    }
  }
  let atlas: AtlasDocument | null = null;
  if (atlasPath !== undefined) {
    const read = readAtlasFile(atlasPath);
    if (!read.ok) throw new ImageCheckError(read.lines.join('\n'));
    atlas = read.atlas;
  }
  let input: CheckInput;
  try {
    input = checkInputOf(sheet, image.bytes, atlas, lock);
  } catch (err) {
    throw new ImageCheckError(`${sheet}: the image cannot be read as a PNG: ${(err as Error).message}`);
  }
  if (normal !== undefined) {
    try {
      input.maps = { normal: { pixels: rgbaOf(decodePng(normal.bytes)), convention: 'y-up' } };
    } catch (err) {
      throw new ImageCheckError(`${basename(normalPath!)}: the normal map cannot be read as a PNG: ${(err as Error).message}`);
    }
  }
  const split = matchOverrides(sheetChecksOf(direction).flatMap(check => check.run(input)), lock);
  return { sheet, findings: split.open, deviations: split.deviations };
}

/** The report of a project's findings, checked against its schema. */
export function reportOf(project: string, found: ProjectFindings): FindingsReport {
  const report: FindingsReport = { version: 1, project, findings: found.findings, deviations: found.deviations };
  const checked = findingsReportSchema.safeParse(report);
  if (!checked.success) throw new Error(`a check returned a finding that does not fit its schema: ${checked.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  return report;
}

/** Numbers as text: whole numbers as they are, others to at most 4 decimals (`--json` prints them whole). */
const shown = (value: number | string): string => (typeof value === 'number' ? String(Number(value.toFixed(4))) : value);

/** One finding as a line: where it is, what was measured against what, and the way out. */
export function formatFinding(finding: Finding): string {
  const where = `${finding.sheet} cell ${finding.cell} (frame ${finding.frame}) at ${finding.x},${finding.y}`;
  const accepted = finding.override ? ` [accepted: ${finding.override.reason}]` : '';
  return `${finding.rule} ${finding.tier} ${where}: measured ${shown(finding.measured)}, threshold ${shown(finding.threshold)}${accepted}. ${finding.hint}`;
}
