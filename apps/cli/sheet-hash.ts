/**
 * Hashes exported sheets so two exports can be compared by what they draw, not by how the files were written (D-10).
 * A sheet is a PNG plus its sibling atlas JSON. The pixels are hashed after decoding, as RGBA with the size in front, so
 * the PNG encoder, its filters and RGB against RGBA cannot change a hash; the atlas is hashed as canonical JSON, so the
 * order of its keys cannot. Both hashes are sha256. scripts/manifest.ts writes them to a committed manifest and checks
 * an export against it.
 */

import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { jsonValueSchema, parseJson, type ManifestFile } from '@diorama/schema';
import { byCodeUnit, canonicalJson, sha256 } from './hashing.js';
import { decodePng } from './png.js';

export interface SheetHash {
  /** sha256 hex of `<w>x<h>:` followed by the decoded RGBA bytes. */
  pixels: string;
  /** sha256 hex of the canonical JSON of the sibling atlas, null when the sheet has none. */
  atlas: string | null;
  /** `<w>x<h>`. */
  size: string;
}

/** The platform a set records when its sheets are the same on every machine: drawn with no browser (D-42). */
export const ANY_PLATFORM = 'any';

/** One set of the manifest: its sheets keyed by the sheet's path under its assets folder without extension, and where they are comparable. */
export interface ManifestSet {
  /** `any` for a set drawn with no browser; absent for a set only comparable on the manifest's own platform. */
  platform?: string;
  sheets: Record<string, SheetHash>;
}

export interface ExportsManifest {
  version: 2;
  /** `<platform>-<arch>` of the machine that hashed the sheets: Chromium output may differ between platforms. */
  platform: string;
  /** Named sets of sheets. */
  sets: Record<string, ManifestSet>;
}

/** A manifest file in the version 2 form: a version 1 file converts in memory, every hash as it was. */
export function toManifest(file: ManifestFile): ExportsManifest {
  if (file.version === 2) return { version: 2, platform: file.platform, sets: Object.fromEntries(Object.entries(file.sets).map(([name, set]) => [name, { ...(set.platform !== undefined ? { platform: set.platform } : {}), sheets: set.sheets }])) };
  return { version: 2, platform: file.platform, sets: Object.fromEntries(Object.entries(file.sets).map(([name, sheets]) => [name, { sheets }])) };
}

export { byCodeUnit, canonicalJson, sha256 };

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

/** Whether a PNG is an 8-bit indexed image (color type 3), which only the pixel backend writes: the image is no browser's. */
function isIndexedPng(file: string): boolean {
  const head = Buffer.alloc(26);
  const fd = openSync(file, 'r');
  try {
    if (readSync(fd, head, 0, 26, 0) < 26) return false;
  } finally {
    closeSync(fd);
  }
  return head.toString('latin1', 1, 4) === 'PNG' && head[25] === 3;
}

/**
 * Where the sheets under an assets folder are comparable (D-42): `any` when every PNG is indexed, which only a pixel sheet drawn
 * with no browser is, so macOS and linux-x64 hash the same pixels; undefined otherwise, which means the manifest's own platform.
 */
export function platformOfAssets(dir: string): string | undefined {
  let png = 0;
  let indexed = 0;
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.png$/i.test(entry.name)) {
        png++;
        if (isIndexedPng(full)) indexed++;
      }
    }
  };
  walk(dir);
  return png > 0 && png === indexed ? ANY_PLATFORM : undefined;
}

/** The manifest as the file is written: sets and sheets sorted, one sheet per line, a newline at the end. */
export function formatManifest(m: ExportsManifest): string {
  const sets = Object.keys(m.sets).sort(byCodeUnit).map(name => {
    const { platform, sheets: hashes } = m.sets[name];
    const sheets = Object.keys(hashes).sort(byCodeUnit).map(key => {
      const { pixels, atlas, size } = hashes[key];
      return `        ${JSON.stringify(key)}: ${JSON.stringify({ pixels, atlas, size })}`;
    });
    const body = [...(platform !== undefined ? [`      "platform": ${JSON.stringify(platform)}`] : []), `      "sheets": {${sheets.length ? `\n${sheets.join(',\n')}\n      ` : ''}}`];
    return `    ${JSON.stringify(name)}: {\n${body.join(',\n')}\n    }`;
  });
  return `{\n  "version": ${m.version},\n  "platform": ${JSON.stringify(m.platform)},\n  "sets": {${sets.length ? `\n${sets.join(',\n')}\n  ` : ''}}\n}\n`;
}

/** How a sheet changed: its image (the decoded pixels or the size), its atlas, or both. */
export type ChangeKind = 'pixels' | 'atlas' | 'both';

/** The kind of change between two hashes of one sheet, or null when they are the same. A size change counts as pixels. */
export function changeKind(before: SheetHash, after: SheetHash): ChangeKind | null {
  const pixels = before.pixels !== after.pixels || before.size !== after.size;
  const atlas = before.atlas !== after.atlas;
  return pixels && atlas ? 'both' : pixels ? 'pixels' : atlas ? 'atlas' : null;
}

/** What differs between the committed sheets of one set and the current ones; each list is sorted, and a changed sheet says what changed. */
export function diffSets(
  committed: Record<string, SheetHash>,
  current: Record<string, SheetHash>,
): { changed: { key: string; kind: ChangeKind }[]; added: string[]; removed: string[] } {
  const changed: { key: string; kind: ChangeKind }[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const key of Object.keys(current)) {
    const before = Object.hasOwn(committed, key) ? committed[key] : undefined;
    if (!before) {
      added.push(key);
      continue;
    }
    const kind = changeKind(before, current[key]);
    if (kind) changed.push({ key, kind });
  }
  for (const key of Object.keys(committed)) if (!Object.hasOwn(current, key)) removed.push(key);
  return { changed: changed.sort((a, b) => byCodeUnit(a.key, b.key)), added: added.sort(byCodeUnit), removed: removed.sort(byCodeUnit) };
}
