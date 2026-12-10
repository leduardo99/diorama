/**
 * Hashes exported sheets so two exports can be compared by what they draw, not by how the files were written (D-10).
 * A sheet is a PNG plus its sibling atlas JSON. The pixels are hashed after decoding, as RGBA with the size in front, so
 * the PNG encoder, its filters and RGB against RGBA cannot change a hash; the atlas is hashed as canonical JSON, so the
 * order of its keys cannot. Both hashes are sha256. scripts/manifest.ts writes them to a committed manifest and checks
 * an export against it.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { jsonValueSchema, parseJson } from '@diorama/schema';
import { decodePng } from './png.js';

export interface SheetHash {
  /** sha256 hex of `<w>x<h>:` followed by the decoded RGBA bytes. */
  pixels: string;
  /** sha256 hex of the canonical JSON of the sibling atlas, null when the sheet has none. */
  atlas: string | null;
  /** `<w>x<h>`. */
  size: string;
}

export interface ExportsManifest {
  version: 1;
  /** `<platform>-<arch>` of the machine that hashed the sheets: Chromium output may differ between platforms. */
  platform: string;
  /** Named sets of sheets, each keyed by the sheet's path under its assets folder without extension. */
  sets: Record<string, Record<string, SheetHash>>;
}

const sha256 = (...parts: (string | Buffer)[]): string => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};

/** Code-unit order, the order `Array.prototype.sort` uses for strings; never locale-dependent. */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** JSON with object keys sorted recursively, array order kept, no whitespace and `-0` written as `0`. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of Object.keys(object).sort(byCodeUnit)) {
      if (object[key] === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(object[key])}`);
    }
    return `{${parts.join(',')}}`;
  }
  if (typeof value === 'number' && Object.is(value, -0)) return '0';
  return JSON.stringify(value) ?? 'null';
}

/** Hashes the decoded pixels of a PNG as RGBA (RGB gets alpha 255), with its size. */
export function hashPixels(png: Buffer): { pixels: string; size: string } {
  const { width, height, channels, pixels } = decodePng(png);
  const size = `${width}x${height}`;
  if (channels === 4) return { pixels: sha256(`${size}:`, pixels), size };
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) pixels.copy(rgba, i * 4, i * 3, i * 3 + 3);
  return { pixels: sha256(`${size}:`, rgba), size };
}

/** Hashes one sheet: the PNG at `pngPath` and the `.json` beside it, if there is one. Errors name the file. */
export function hashSheet(pngPath: string): SheetHash {
  let hashed: { pixels: string; size: string };
  try {
    hashed = hashPixels(readFileSync(pngPath));
  } catch (error) {
    throw new Error(`${pngPath}: ${(error as Error).message}`);
  }
  const atlasPath = pngPath.replace(/\.png$/i, '.json');
  let atlas: string | null = null;
  if (atlasPath !== pngPath && existsSync(atlasPath)) {
    // The atlas is hashed as a document, as it was read: what it holds is the exporter's business (it checks every atlas), not the hash's.
    const parsed = parseJson(readFileSync(atlasPath, 'utf8'), jsonValueSchema, atlasPath);
    if (!parsed.ok) throw new Error(parsed.lines.join('\n'));
    atlas = sha256(canonicalJson(parsed.value));
  }
  return { pixels: hashed.pixels, atlas, size: hashed.size };
}

/** Every sheet under an assets folder, keyed by its path relative to it without extension, with `/`. Keys come out sorted. */
export function hashAssets(dir: string): Record<string, SheetHash> {
  const keys: string[] = [];
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.png$/i.test(entry.name)) keys.push(relative(dir, full).split(sep).join('/').replace(/\.png$/i, ''));
    }
  };
  walk(dir);
  const out: Record<string, SheetHash> = {};
  for (const key of keys.sort(byCodeUnit)) out[key] = hashSheet(join(dir, `${key}.png`));
  return out;
}

/** The manifest as the file is written: sets and sheets sorted, one sheet per line, a newline at the end. */
export function formatManifest(m: ExportsManifest): string {
  const sets = Object.keys(m.sets).sort(byCodeUnit).map(name => {
    const sheets = Object.keys(m.sets[name]).sort(byCodeUnit).map(key => {
      const { pixels, atlas, size } = m.sets[name][key];
      return `      ${JSON.stringify(key)}: ${JSON.stringify({ pixels, atlas, size })}`;
    });
    return `    ${JSON.stringify(name)}: {${sheets.length ? `\n${sheets.join(',\n')}\n    ` : ''}}`;
  });
  return `{\n  "version": ${m.version},\n  "platform": ${JSON.stringify(m.platform)},\n  "sets": {${sets.length ? `\n${sets.join(',\n')}\n  ` : ''}}\n}\n`;
}

/** What differs between the committed sheets of one set and the current ones, each list sorted. */
export function diffSets(
  committed: Record<string, SheetHash>,
  current: Record<string, SheetHash>,
): { changed: string[]; added: string[]; removed: string[] } {
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const key of Object.keys(current)) {
    const before = Object.hasOwn(committed, key) ? committed[key] : undefined;
    if (!before) added.push(key);
    else if (before.pixels !== current[key].pixels || before.atlas !== current[key].atlas || before.size !== current[key].size) changed.push(key);
  }
  for (const key of Object.keys(committed)) if (!Object.hasOwn(current, key)) removed.push(key);
  return { changed: changed.sort(byCodeUnit), added: added.sort(byCodeUnit), removed: removed.sort(byCodeUnit) };
}
