/**
 * What `npm run inspect` says about a sheet's maps (VOL-02, D-14): the texture memory the sheet takes in a game's video memory (its color picture and each map
 * beside it, `width * height * 4` bytes apiece) against the project's budget, the project's total, and whether the sheet's normal map is valid. A map
 * is the file `<sheet>.normal.png` or `<sheet>.emissive.png` next to the sheet's PNG, written when the project's lock opts in (`maps` of `style.lock.json`).
 *
 * Every PNG here comes from a project folder, so each is read as an input that is not trusted: its header says its size before anything is inflated, and a file
 * of more than `MAX_IMAGE_PIXELS` pixels or `MAX_IMAGE_BYTES` bytes is refused with a line, never decoded (T-03-30).
 *
 * No render and no browser: the numbers come from the files, so `inspect` stays a command that needs none.
 */

import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { alphaPlaneOf, edgeOnCells, normalMapIssues, textureMemoryOf, NORMAL_LIMITS, type EdgeOnCell, type NormalMapIssue } from '@diorama/core/measure';
import { parseStyleLock } from '@diorama/schema';
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS } from '../checks.js';
import { decodePng, declaredPngSize, type Decoded } from '../png.js';
import { LAYOUT } from '../project.js';

/** The texture memory one sheet and its maps may take before `inspect` warns, in MiB, when the lock does not say (a 4096 x 4096 RGBA8 texture). */
export const DEFAULT_BUDGET_MB = 64;

/** The most sheets the project total reads the header of: a folder with more is not a project's `assets/`. */
const MAX_SHEETS_COUNTED = 20000;

const MIB = 1024 * 1024;

/** What `inspectMaps` found about one sheet. */
export interface MapsReport {
  textureMemory: {
    /** The bytes of the color picture and its maps. */
    bytes: number;
    /** The maps found beside the sheet: `normal`, `emissive`. */
    maps: string[];
    budgetMb: number;
    overBudget: boolean;
  };
  /** The sheet's normal map, when it has one. */
  normal?: { file: string; issues: NormalMapIssue[]; unreadable?: string; /** The cells whose surface is edge-on away from the outline (a warning, the map is still valid). */ edgeOn?: { cell: string; share: number }[] };
  /** The emissive map is not judged here; a size that is not the sheet's is said. */
  emissive?: { file: string; unreadable?: string; sizeMismatch?: boolean };
  /** The project's sheets and their texture memory in total, when the sheet is in a project's `assets/`. */
  project?: { sheets: number; bytes: number };
  /** Lines to print, in order. */
  lines: string[];
  /** True when the sheet's normal map is invalid or cannot be read: `inspect` exits 1. */
  failed: boolean;
}

/** MiB to two places. */
const mib = (bytes: number) => (bytes / MIB).toFixed(2);

/** The size a file's header declares, read from its first bytes only, or why it cannot be a map. */
function headerOf(file: string): { width: number; height: number } | string {
  const size = statSync(file).size;
  if (size > MAX_IMAGE_BYTES) return `it is ${size} bytes: images of more than ${MAX_IMAGE_BYTES} bytes are not read`;
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(24);
    const n = readSync(fd, head, 0, 24, 0);
    const declared = n === 24 && head.toString('hex', 0, 8) === '89504e470d0a1a0a' ? declaredPngSize(head) : null;
    if (!declared) return 'it is not a PNG file';
    if (declared.width * declared.height > MAX_IMAGE_PIXELS) return `it is ${declared.width}x${declared.height}: images of more than ${MAX_IMAGE_PIXELS} pixels are not read`;
    return declared;
  } finally {
    closeSync(fd);
  }
}

/** The RGBA bytes of a decoded image (a PNG with no alpha is opaque). */
function rgbaOf(image: Decoded): Uint8Array {
  if (image.channels === 4) return new Uint8Array(image.pixels.buffer, image.pixels.byteOffset, image.pixels.length);
  const out = new Uint8Array(image.width * image.height * 4);
  for (let i = 0; i < image.width * image.height; i++) {
    out[i * 4] = image.pixels[i * 3];
    out[i * 4 + 1] = image.pixels[i * 3 + 1];
    out[i * 4 + 2] = image.pixels[i * 3 + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** The cells of a sheet, from its atlas when it has one that says them (a number of each), else the whole sheet as one. */
function cellsOf(base: string, width: number, height: number): { name: string; cell: EdgeOnCell }[] {
  try {
    const atlas = JSON.parse(readFileSync(`${base}.json`, 'utf8')) as { frames?: Record<string, Partial<EdgeOnCell>> };
    const cells = Object.entries(atlas.frames ?? {}).flatMap(([name, f]) => (f && [f.x, f.y, f.width, f.height].every(v => Number.isInteger(v)) ? [{ name, cell: f as EdgeOnCell }] : []));
    if (cells.length > 0) return cells;
  } catch {
    // no atlas beside the sheet: it is one cell
  }
  return [{ name: 'sheet', cell: { x: 0, y: 0, width, height } }];
}

/** The cells of a normal map that are edge-on away from their outline. */
function edgeOnFindings(base: string, normal: Decoded): { cell: string; share: number }[] {
  const cells = cellsOf(base, normal.width, normal.height);
  return edgeOnCells(rgbaOf(normal), normal.width, normal.height, cells.map(c => c.cell)).map(f => ({ cell: cells[f.cell].name, share: f.share }));
}

/** The sheets under a project's `assets/` (every PNG that is not a map) and the maps each has beside it. */
function projectSheets(assets: string): { width: number; height: number; maps: number }[] {
  const found: { width: number; height: number; maps: number }[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (found.length >= MAX_SHEETS_COUNTED) return;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && /\.png$/i.test(entry.name) && !/\.(normal|emissive)\.png$/i.test(entry.name)) {
        const header = headerOf(path);
        if (typeof header === 'string') continue;
        const base = path.replace(/\.png$/i, '');
        found.push({ ...header, maps: ['normal', 'emissive'].filter(kind => existsSync(`${base}.${kind}.png`)).length });
      }
    }
  };
  walk(assets);
  return found;
}

/**
 * Judges the maps of the sheet at `file`, whose color picture is `color`. `convention` is the flag the sheet's normal map carries (the atlas's, when it has
 * one); with none given it is `y-up`, the convention maps are encoded in.
 */
export function inspectMaps(file: string, color: Decoded, convention: string | undefined = 'y-up'): MapsReport {
  const base = file.replace(/\.png$/i, '');
  const lines: string[] = [];
  let failed = false;

  // The project: its root is the folder that holds `assets/`, and its lock gives the budget.
  const marker = `${sep}${LAYOUT.assets}${sep}`;
  const at = file.lastIndexOf(marker);
  const projectDir = at >= 0 ? file.slice(0, at) : undefined;
  let budgetMb = DEFAULT_BUDGET_MB;
  if (projectDir && existsSync(join(projectDir, 'style.lock.json'))) {
    const parsed = parseStyleLock(readFileSync(join(projectDir, 'style.lock.json'), 'utf8'));
    if (parsed.ok && parsed.value.maps?.budgetMb !== undefined) budgetMb = parsed.value.maps.budgetMb;
  }

  const report: MapsReport = { textureMemory: { bytes: 0, maps: [], budgetMb, overBudget: false }, lines, failed };

  const normalFile = `${base}.normal.png`;
  if (existsSync(normalFile)) {
    report.textureMemory.maps.push('normal');
    const header = headerOf(normalFile);
    const name = normalFile.slice(normalFile.lastIndexOf(sep) + 1);
    if (typeof header === 'string') {
      report.normal = { file: name, issues: [], unreadable: header };
      lines.push(`  ✖ normal map ${name}: ${header}`);
      failed = true;
    } else {
      let normal: Decoded | undefined;
      try {
        normal = decodePng(readFileSync(normalFile));
      } catch (err) {
        report.normal = { file: name, issues: [], unreadable: (err as Error).message };
        lines.push(`  ✖ normal map ${name}: cannot be read as a PNG: ${(err as Error).message}`);
        failed = true;
      }
      if (normal) {
        const issues = normalMapIssues(rgbaOf(normal), alphaPlaneOf(color.pixels, color.channels), color.width, color.height, convention);
        report.normal = { file: name, issues };
        if (issues.length === 0) lines.push(`  normal map: valid (${name}, convention ${convention})`);
        const edgeOn = edgeOnFindings(base, normal);
        if (edgeOn.length > 0) {
          report.normal.edgeOn = edgeOn;
          const worst = edgeOn.reduce((a, b) => (b.share > a.share ? b : a));
          lines.push(`  ⚠ normal map ${name}: ${edgeOn.length} cell${edgeOn.length === 1 ? '' : 's'} (worst ${worst.cell}: ${(worst.share * 100).toFixed(1)}%) with more than ${(NORMAL_LIMITS.edgeOn.share * 100).toFixed(1)}% of the surface edge-on away from the outline: a part's normals probably point into it (a bent tube or loft built inside out); look at the normal map of that cell`);
        }
        for (const issue of issues) {
          lines.push(`  ✖ normal map ${name}: ${issue.message}${issue.count > 1 ? ` (${issue.count} pixels have this problem)` : ''} [${issue.code}]`);
          failed = true;
        }
      }
    }
  }

  const emissiveFile = `${base}.emissive.png`;
  if (existsSync(emissiveFile)) {
    report.textureMemory.maps.push('emissive');
    const header = headerOf(emissiveFile);
    const name = emissiveFile.slice(emissiveFile.lastIndexOf(sep) + 1);
    if (typeof header === 'string') {
      report.emissive = { file: name, unreadable: header };
      lines.push(`  ⚠ emissive map ${name}: ${header}`);
    } else {
      const sizeMismatch = header.width !== color.width || header.height !== color.height;
      report.emissive = { file: name, sizeMismatch };
      if (sizeMismatch) lines.push(`  ⚠ emissive map ${name} is ${header.width}x${header.height} and the sheet ${color.width}x${color.height}: a map has the size of its sheet`);
    }
  }

  const bytes = textureMemoryOf(color.width, color.height, report.textureMemory.maps.length);
  report.textureMemory.bytes = bytes;
  report.textureMemory.overBudget = bytes > budgetMb * MIB;
  const parts = ['color', ...report.textureMemory.maps].join(' + ');
  lines.unshift(`  texture memory: ${mib(bytes)} MiB (${parts}) of ${budgetMb} MiB per sheet`);
  if (report.textureMemory.overBudget) {
    lines.splice(1, 0, `  ⚠ texture memory ${mib(bytes)} MiB is over the ${budgetMb} MiB budget: split the sheet, scale it down, or raise maps.budgetMb in style.lock.json`);
  }

  if (projectDir && existsSync(join(projectDir, LAYOUT.assets))) {
    const sheets = projectSheets(join(projectDir, LAYOUT.assets));
    const total = sheets.reduce((sum, s) => sum + textureMemoryOf(s.width, s.height, s.maps), 0);
    report.project = { sheets: sheets.length, bytes: total };
    lines.push(`  project texture memory: ${mib(total)} MiB in ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}`);
  }

  report.failed = failed;
  return report;
}
