/**
 * The one place an atlas is assembled (REND-01). `buildAtlas` turns what a backend reported into the JSON document of a
 * sheet (frames across, directions down, the pivot, `meta.data`), `buildGroupAtlas` does it for a grid or compact group,
 * and `writeAtlas` writes any of them once the strict schema accepts the text, so no exported atlas carries a field the
 * schema does not know.
 */

import { writeFile } from 'node:fs/promises';
import { basename, relative } from 'node:path';
import { parseAtlas, type AtlasDocument } from '@diorama/schema';
import type { TrimmedFrame } from '../trim.js';
import type { BackendOutput, GroupMeta, MapsWanted, RenderGroupRequest, RenderRequest } from './backend.js';
import { MAPS_CONTRACT, NORMAL_CONVENTION, mapFile } from './maps.js';

/** A sheet's path under `sheets/` without its extension: `props/crate.ts` is `props/crate`. */
export const sheetBase = (sheet: string): string => sheet.replace(/\.(ts|js)$/, '');

/** The extension of an image file of a format. */
export const imageExtension = (format: 'png' | 'jpeg'): 'png' | 'jpg' => (format === 'jpeg' ? 'jpg' : 'png');

/** Where the trim put each frame, and the pages it made: what the atlas of a trimmed sheet adds. */
export interface TrimmedLayout {
  frames: Record<string, TrimmedFrame>;
  /** The file name of each page (`idle.png`, `idle.1.png`). */
  pageNames: string[];
  /** The first page's size. */
  width: number;
  height: number;
}

/** A frame as the atlas holds it; the keys the trim adds (`page`, `ox`...) are merged in after. */
type AtlasFrame = Record<string, unknown>;

/**
 * The atlas of a sheet with more than one cell or with `data`, null for a single image without either. With directions, rows are directions and frames are named `<direction>_<frame>`
 * (`SW_3`). A trimmed sheet says where each frame sits on its page and where it sat in its cell. `lockHash` is the hash of what
 * the sheet read of the style lock (`lockHashOfStamp`), absent for a project with no lock. The contract's `filter`, `displayScale`
 * and `padding` fields are not written: no renderer asks for them, and a player reads their absence as a linear, unpadded sheet.
 *
 * `maps` says which maps the sheet carries (atlas contract 3): the atlas then lists them in `meta.maps`, stamps `meta.data.contract: 3`, and exists even for a single
 * image with no `data`. A sheet that carries none gets neither field, so its atlas is what it always was (D-45).
 */
export function buildAtlas(output: BackendOutput, request: RenderRequest, trimmed?: TrimmedLayout, lockHash?: string, maps?: MapsWanted): AtlasDocument | null {
  const meta = output.meta;
  const finalScale = output.scale;
  const width = meta.width;
  const height = meta.height;
  const frameCount = meta.frameCount ?? 1;
  const frameWidth = meta.frameWidth ?? width;
  const frameHeight = meta.frameHeight ?? height;
  const fps = meta.fps ?? 5;
  const directionCount = meta.directionCount ?? 1;
  const directionNames = meta.directionNames ?? ['S'];
  const carries = maps !== undefined && (maps.normal || maps.emissive);
  if (!(frameCount > 1 || directionCount > 1 || meta.data || carries)) return null;
  const data = carries ? { ...(meta.data ?? {}), contract: MAPS_CONTRACT } : meta.data;

  const frames: Record<string, AtlasFrame> = {};
  for (let d = 0; d < directionCount; d++)
  for (let f = 0; f < frameCount; f++) {
    const frameName = directionCount > 1 ? `${directionNames[d]}_${f}` : `frame_${f}`;
    const cellX = f * frameWidth;
    const cellY = d * frameHeight;
    frames[frameName] = {
      x: Math.round(cellX * finalScale),
      y: Math.round(cellY * finalScale),
      width: Math.round(frameWidth * finalScale),
      height: Math.round(frameHeight * finalScale),
      logical: {
        x: cellX,
        y: cellY,
        width: frameWidth,
        height: frameHeight,
      },
      ...(directionCount > 1 ? { direction: directionNames[d], frame: f } : {}),
    };
  }

  let trimmedMeta: Record<string, unknown> = {};
  if (trimmed) {
    for (const [name, cut] of Object.entries(trimmed.frames)) {
      const { page, ...rect } = cut;
      frames[name] = { ...frames[name], ...rect, ...(trimmed.pageNames.length > 1 ? { page } : {}) };
    }
    trimmedMeta = {
      trimmed: true,
      ...(trimmed.pageNames.length > 1 ? { pages: trimmed.pageNames } : {}),
      width: trimmed.width,
      height: trimmed.height,
    };
  }

  const ext = imageExtension(output.format);
  return {
    meta: {
      project: request.project,
      mode: directionCount > 1 ? 'directions' : 'strip',
      frameCount,
      ...(directionCount > 1
        ? {
            directions: directionNames,
            directionFacings: meta.directionFacings,
            directionOrder: 'row 0 faces the camera (S); each next row turns clockwise on screen',
          }
        : {}),
      ...(meta.pivot
        ? { pivot: { x: Math.round(meta.pivot.x * finalScale), y: Math.round(meta.pivot.y * finalScale), logical: meta.pivot } }
        : {}),
      ...(data ? { data } : {}),
      frameWidth: Math.round(frameWidth * finalScale),
      frameHeight: Math.round(frameHeight * finalScale),
      fps,
      width: width * finalScale,
      height: height * finalScale,
      scale: finalScale,
      format: output.format,
      image: `${basename(sheetBase(request.sheet))}.${ext}`,
      ...(meta.animations ? { animations: meta.animations } : {}),
      ...trimmedMeta,
      ...(carries
        ? {
            maps: {
              ...(maps.normal ? { normal: { image: mapFile(sheetBase(request.sheet), 'normal', 0), convention: NORMAL_CONVENTION, encoding: 'rgb8' } } : {}),
              ...(maps.emissive ? { emissive: { image: mapFile(sheetBase(request.sheet), 'emissive', 0) } } : {}),
            },
          }
        : {}),
      ...(lockHash ? { lockHash } : {}),
    },
    frames,
  } as AtlasDocument;
}

/** The atlas of a group sheet: each member's cell on the image, the layout and its gap. `image` is the image's file name; `lockHash` as in `buildAtlas`. */
export function buildGroupAtlas(output: BackendOutput<GroupMeta>, request: RenderGroupRequest, image: string, lockHash?: string): AtlasDocument {
  const scale = output.scale;
  const frames: Record<string, AtlasFrame> = {};
  for (const [name, f] of Object.entries(output.meta.frames)) {
    frames[name] = {
      x: Math.round(f.x * scale),
      y: Math.round(f.y * scale),
      width: Math.round(f.width * scale),
      height: Math.round(f.height * scale),
      logical: { x: f.x, y: f.y, width: f.width, height: f.height },
    };
  }
  return {
    meta: {
      project: request.project,
      mode: request.layout,
      itemCount: request.sheets.length,
      gap: output.meta.gap,
      cols: output.meta.cols,
      rows: output.meta.rows,
      width: output.meta.width * scale,
      height: output.meta.height * scale,
      scale,
      format: output.format,
      image,
      ...(lockHash ? { lockHash } : {}),
    },
    frames,
  } as AtlasDocument;
}

/** The text an atlas is written as, or why the schema refuses it (the text itself is what is checked: a NaN fails here). */
export function atlasText(file: string, atlas: unknown): { ok: true; text: string } | { ok: false; message: string } {
  const text = JSON.stringify(atlas, null, 2);
  const checked = parseAtlas(text, basename(file));
  if (!checked.ok) return { ok: false, message: `the atlas ${relative(process.cwd(), file).replace(/\\/g, '/')} does not fit the schema, so it was not written:\n${checked.lines.join('\n')}` };
  return { ok: true, text };
}

/**
 * Writes an atlas, once the strict schema accepts what is about to be written (the text itself is what is checked, so a
 * value JSON would change, a NaN, fails here): no exported atlas carries a field the schema does not know.
 */
export async function writeAtlas(file: string, atlas: unknown, error: (lines: string) => Error): Promise<void> {
  const text = atlasText(file, atlas);
  if (!text.ok) throw error(text.message);
  await writeFile(file, text.text, 'utf-8');
}
