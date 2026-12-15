/**
 * The last stage of the render pipeline: puts a `RenderedSheet` on the disk (REND-01). It owns the file layout (a
 * sheet's pages next to its atlas, the stale pages of an earlier trimmed export removed) and the one rule that an atlas
 * is checked against the strict schema before anything of the sheet is written, so a bad atlas leaves no image behind.
 */

import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pageFile } from '../trim.js';
import { atlasText, imageExtension } from './atlas.js';
import { SheetError, type RenderGroupRequest } from './backend.js';
import type { RenderedSheet } from './render-sheet.js';

/** Where a group sheet goes under `assets/` (no extension) and the file name its atlas gives the image. */
export function groupTarget(request: RenderGroupRequest, format: 'png' | 'jpeg'): { outRelBase: string; imageName: string } {
  let folder = '';
  let defaultName = `sheet-${request.layout}`;
  if (request.folder) {
    folder = request.folder.replace(/\\/g, '/').replace(/^\//, '').replace(/\/+$/, '');
    const parts = folder.split('/');
    defaultName = `${parts[parts.length - 1]}-${request.layout}`;
  }
  const name = request.sheetName ? request.sheetName.replace(/\.(png|jpe?g)$/i, '') : defaultName;
  return { outRelBase: folder ? `${folder}/${name}` : name, imageName: `${name}.${imageExtension(format)}` };
}

/** Removes the pages after `keep` of a sheet (`idle.1.png`...) that an earlier, longer trimmed export left. */
async function removeExtraPages(base: string, ext: string, keep: number): Promise<void> {
  for (let page = Math.max(1, keep); existsSync(`${base}.${page}.${ext}`); page++) await rm(`${base}.${page}.${ext}`);
}

/** What `writeRenderedSheet` wrote: the first page, and the atlas when one was written. */
export interface WrittenSheet {
  imagePath: string;
  atlasPath?: string;
  /** The first page's size, in bytes. */
  imageBytes: number;
}

/**
 * Writes `rendered` at `outRelBase` (the sheet's path under `assetsDir`, no extension): its pages (`idle.png`,
 * `idle.1.png`) and, unless `noJson`, its atlas. The atlas is checked first.
 */
export async function writeRenderedSheet(
  rendered: RenderedSheet,
  assetsDir: string,
  outRelBase: string,
  options: { noJson?: boolean } = {},
): Promise<WrittenSheet> {
  const ext = imageExtension(rendered.format);
  const base = resolve(assetsDir, outRelBase);
  const atlasPath = rendered.atlas && !options.noJson ? `${base}.json` : undefined;

  let text: string | undefined;
  if (rendered.atlas && atlasPath) {
    const checked = atlasText(atlasPath, rendered.atlas);
    if (!checked.ok) throw new SheetError(checked.message);
    text = checked.text;
  }

  await mkdir(dirname(base), { recursive: true });
  const names = rendered.pages.map((_, page) => pageFile(basename(base), page, ext));
  for (const [page, bytes] of rendered.pages.entries()) await writeFile(resolve(dirname(base), names[page]), bytes);
  if (rendered.pagesOwned) await removeExtraPages(base, ext, rendered.pages.length);
  // The maps (atlas contract 3) sit beside the pages, named `<sheet>.normal.png`, with the same page numbering; a sheet that no longer carries one loses the file an earlier export left.
  for (const kind of ['normal', 'emissive'] as const) {
    const mapBase = `${base}.${kind}`;
    const kept = rendered.maps?.[kind] ?? [];
    for (const [page, bytes] of kept.entries()) await writeFile(resolve(dirname(base), pageFile(basename(mapBase), page, 'png')), bytes);
    // A sheet of that very name (`sphere.normal.ts`, with an atlas of its own) is not a stale map.
    if (rendered.pagesOwned && !existsSync(`${mapBase}.json`)) {
      if (kept.length === 0 && existsSync(`${mapBase}.png`)) await rm(`${mapBase}.png`);
      await removeExtraPages(mapBase, 'png', Math.max(1, kept.length));
    }
  }
  if (atlasPath && text !== undefined) await writeFile(atlasPath, text, 'utf-8');

  return { imagePath: resolve(dirname(base), names[0]), ...(atlasPath ? { atlasPath } : {}), imageBytes: rendered.pages[0].length };
}
