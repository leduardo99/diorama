/**
 * The one entry point every exported sheet goes through (REND-01, D-33 step 2): `renderSheet(session, request)`. Four
 * stages, so a later backend replaces only the first:
 *
 *   1. the backend renders and returns bytes (`session.render`);
 *   2. `buildAtlas` assembles the atlas (apps/cli/render/atlas.ts);
 *   3. the post-process trims, when asked (`--trim`, RGBA sheets with frames or directions);
 *   4. `writeRenderedSheet` writes the files (apps/cli/render/write.ts), a separate call so a cache can sit before it.
 *
 * Nothing here touches the disk: what comes back is what the export writes, byte for byte.
 */

import { formatIssues, validateAtlasData } from '@diorama/schema';
import { decodePng, encodePng } from '../png.js';
import { DEFAULT_MAX_PAGE, pageFile, trimSheet } from '../trim.js';
import { basename } from 'node:path';
import { buildAtlas, buildGroupAtlas, imageExtension, sheetBase, type TrimmedLayout } from './atlas.js';
import { SheetError, type BackendSession, type RenderGroupRequest, type RenderRequest } from './backend.js';
import { groupTarget } from './write.js';
import type { AtlasDocument } from '@diorama/schema';

/** A sheet as the exporter writes it: the image pages, its atlas, and what the summary prints. */
export interface RenderedSheet {
  /** The image: one page, or one per page of a trimmed sheet. */
  pages: Uint8Array[];
  format: 'png' | 'jpeg';
  /** The atlas JSON, null for a single image without `data`. */
  atlas: AtlasDocument | null;
  /** Tokens and fields the render read; `{}` until the style lock. */
  reads: Record<string, string>;
  /** Whether extra pages next to this one (`idle.1.png`) belong to this sheet, so the writer removes the stale ones. */
  pagesOwned: boolean;
  /** The resolution the summary prints: `192x192 @2x (8 directions)`. */
  label: string;
  /** How many frames the atlas holds, undefined without one. */
  frames?: number;
  /** A trimmed sheet's bytes: the untrimmed image, and every page after the trim. */
  trim?: { before: number; after: number };
  /** The time the backend took to draw (and shoot) the sheet, in ms. */
  backendMs: number;
}

/**
 * Renders one sheet of a project into its pages and atlas. Throws `SheetError` for a sheet that declares something the
 * atlas cannot hold (an animation past its frames, `data` that does not fit, no frame at all), before anything is written.
 */
export async function renderSheet(session: BackendSession, request: RenderRequest): Promise<RenderedSheet> {
  const started = Date.now();
  const output = await session.render(request);
  const backendMs = Date.now() - started;
  const options = request.options;
  const meta = output.meta;
  const format = output.format;
  const ext = imageExtension(format);
  const finalScale = output.scale;
  const frameCount = meta.frameCount ?? 1;
  const directionCount = meta.directionCount ?? 1;

  if (!(frameCount >= 1)) throw new SheetError(`${request.sheet}: the sheet declares no frame (frames: ${frameCount}); a sheet has at least one.`);

  // Validate named animations before anything is written, so a bad declaration leaves no output behind.
  for (const [animName, indices] of Object.entries(meta.animations ?? {})) {
    if (!Array.isArray(indices) || indices.some(i => !Number.isInteger(i) || i < 0 || i >= frameCount)) {
      throw new SheetError(`animation "${animName}" must list frame indices from 0 to ${frameCount - 1}`);
    }
  }

  // The data the asset declares for the game is checked too, so a bad declaration leaves no output behind.
  if (meta.data) {
    const declared = validateAtlasData(meta.data);
    if (!declared.ok) throw new SheetError(`the sheet's \`data\` does not fit the atlas:\n${formatIssues(request.sheet, declared.issues).join('\n')}`);
  }

  // --trim: each frame cut to its drawn pixels, packed in pages (apps/cli/trim.ts). The atlas then says where each frame
  // sits on its page and where it sat in its cell, so it lands where it did.
  let pages: Uint8Array[] = [output.image];
  let trimBytes: { before: number; after: number } | undefined;
  let layout: TrimmedLayout | undefined;
  const untrimmed = buildAtlas(output, request);
  if (untrimmed && options.trim && ext === 'png' && !options.noJson && (frameCount > 1 || directionCount > 1)) {
    const before = output.image.length;
    const cells = Object.entries(untrimmed.frames).map(([name, f]) => ({ name, x: f.x, y: f.y, width: f.width, height: f.height }));
    let trimmed: ReturnType<typeof trimSheet>;
    try {
      trimmed = trimSheet(decodePng(Buffer.from(output.image)), cells, options.maxPage ?? DEFAULT_MAX_PAGE);
    } catch (err) {
      throw new SheetError(String((err as Error).message));
    }
    const pageNames = trimmed.pages.map((_, page) => pageFile(basename(sheetBase(request.sheet)), page, ext));
    let after = 0;
    pages = [];
    for (const image of trimmed.pages) {
      // Flat-coloured art often packs smaller without row filters, soft shading with them: keep the smaller of the two.
      const plain = encodePng(image.width, image.height, image.pixels, { filter: 'none', level: 9 });
      const filtered = encodePng(image.width, image.height, image.pixels, { filter: 'adaptive', level: 9 });
      const bytes = filtered.length < plain.length ? filtered : plain;
      pages.push(bytes);
      after += bytes.length;
    }
    layout = { frames: trimmed.frames, pageNames, width: trimmed.pages[0].width, height: trimmed.pages[0].height };
    trimBytes = { before, after };
  }
  const atlas = layout ? buildAtlas(output, request, layout) : untrimmed;

  const sheetParts = [frameCount > 1 ? `${frameCount} frames` : '', directionCount > 1 ? `${directionCount} directions` : ''].filter(Boolean);
  const scaleLabel = finalScale !== 1 ? ` @${finalScale}x` : '';
  const label = `${meta.width * finalScale}x${meta.height * finalScale}${scaleLabel}${sheetParts.length ? ` (${sheetParts.join(', ')})` : ''}`;

  return {
    pages,
    format,
    atlas,
    reads: output.reads,
    pagesOwned: atlas !== null,
    label,
    ...(atlas ? { frames: Object.keys(atlas.frames).length } : {}),
    ...(trimBytes ? { trim: trimBytes } : {}),
    backendMs,
  };
}

/** Renders the sheets of a request into one image (`--grid`, `--compact`), with an atlas of where each member went (D-40). */
export async function renderGroup(session: BackendSession, request: RenderGroupRequest): Promise<RenderedSheet> {
  if (!session.renderGroup) throw new SheetError('this backend cannot draw group sheets (--grid, --compact)');
  const started = Date.now();
  const output = await session.renderGroup(request);
  const backendMs = Date.now() - started;
  const scale = output.scale;
  const { imageName } = groupTarget(request, output.format);
  const atlas = buildGroupAtlas(output, request, imageName);
  const scaleLabel = scale !== 1 ? ` @${scale}x` : '';
  return {
    pages: [output.image],
    format: output.format,
    atlas,
    reads: output.reads,
    pagesOwned: false,
    label: `${output.meta.width * scale}x${output.meta.height * scale}${scaleLabel}`,
    frames: Object.keys(atlas.frames).length,
    backendMs,
  };
}
