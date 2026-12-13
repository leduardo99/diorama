/**
 * The check runner (CHK-01, CHK-02, D-22, ARCH-04): turns a sheet the exporter drew into the input of the checks of the project's
 * art direction, runs them, and sorts the findings into open ones and deviations the style lock declares.
 *
 * Which checks run is the direction's (`directions[...].checks`, apps/cli/directions.ts): this file never asks what the direction
 * is, and a direction with no checks renders nothing here, so `check` on a volume project starts no browser. Export judges each
 * sheet right after drawing it and prints the findings with exit 0; `check` renders the sheets (from the render cache when nothing
 * changed) and exits 1 on any open A1 finding.
 *
 * A deviation (D-06) is an entry of the lock's `overrides` whose `field` is `rule:<ID>`, whose `target` names the sheet (its id or
 * a glob) and whose `reason` says something. An override of any other field (`outline`) changes how a sheet is drawn and exempts no rule.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtDirection } from '@diorama/core/direction';
import type { CheckCell, CheckInput, Finding } from '@diorama/core/checks';
import { findingsReportSchema, jsonValueSchema, parseJson, type AtlasDocument, type FindingsReport } from '@diorama/schema';
import { decodePng } from './png.js';
import { directionOf } from './directions.js';
import { listSheets, type ProjectRef } from './project.js';
import { SheetError } from './render/backend.js';
import { openProjectRenderer } from './render/project-sheets.js';
import type { RenderedSheet } from './render/render-sheet.js';
import { targetMatches } from './render/backends/pixel.js';

/** What a project's checks found. */
export interface ProjectFindings {
  /** Open findings, in sheet order then cell order. */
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

/** What a check is given for a sheet: the decoded image (with its palette indices when it is an indexed PNG), the cells, the atlas and the lock. */
export function checkInputOf(sheet: string, png: Uint8Array, atlas: AtlasDocument | null, lock: unknown): CheckInput {
  const decoded = decodePng(Buffer.from(png));
  const scale = atlas && typeof atlas.meta.scale === 'number' && atlas.meta.scale >= 1 ? atlas.meta.scale : 1;
  return {
    sheet,
    width: decoded.width,
    height: decoded.height,
    scale,
    pixels: decoded.pixels,
    indices: decoded.indices ?? null,
    palette: decoded.palette ?? null,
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
  return direction.checks.flatMap(check => check.run(input));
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
