/**
 * The one entry point every exported sheet goes through (REND-01, D-33 step 2): `renderSheet(session, request)`. Four
 * stages, so a later backend replaces only the first:
 *
 *   1. the backend renders and returns bytes (`session.render`);
 *   2. `buildAtlas` assembles the atlas (apps/cli/render/atlas.ts);
 *   3. the post-process trims, when asked (`--trim`, RGBA sheets with frames or directions);
 *   4. `writeRenderedSheet` writes the files (apps/cli/render/write.ts), a separate call so a cache can sit before it.
 *
 * Between stage 1 and stage 4 sits the render cache (apps/cli/render/cache.ts, REND-02): given one, `renderSheet` looks the
 * sheet up by its key first and, on a hit, returns the stored pages and atlas without asking the session for anything (a
 * `lazySession` then never starts a browser); on a miss it renders as before and stores the result.
 *
 * Nothing here touches the disk: what comes back is what the export writes, byte for byte, hit or miss.
 */

import { formatIssues, jsonValueSchema, parseJson, validateAtlasData } from '@diorama/schema';
import { decodePng, encodePng, type Decoded } from '../png.js';
import { DEFAULT_MAX_PAGE, pageFile, trimSheet, type Companion } from '../trim.js';
import { basename } from 'node:path';
import { buildAtlas, buildGroupAtlas, imageExtension, sheetBase, type TrimmedLayout } from './atlas.js';
import { finishNormalMap } from '@diorama/core/measure';
import { deriveEmissive } from './emissive.js';
import { lockMapsOf, normalSpreadReach } from './maps.js';
import { SheetError, type BackendSession, type MapsWanted, type RenderGroupRequest, type RenderRequest } from './backend.js';
import { groupTarget } from './write.js';
import type { RenderCache, StoredSheet } from './cache.js';
import type { Keyer } from './key.js';
import { lockHashOfStamp, readValueOf, type LockSource, type LockStamp } from './lock-hash.js';
import type { AtlasDocument } from '@diorama/schema';

/** A sheet as the exporter writes it: the image pages, its atlas, and what the summary prints. */
export interface RenderedSheet {
  /** The image: one page, or one per page of a trimmed sheet. */
  pages: Uint8Array[];
  /** The maps the sheet carries (atlas contract 3), each with one image per page like `pages`; absent for a sheet with none. */
  maps?: SheetMaps;
  format: 'png' | 'jpeg';
  /** The atlas JSON, null for a single image without `data`. */
  atlas: AtlasDocument | null;
  /** What the render read of the style lock, by name (`'*'` is the whole lock); `{}` for a project with no lock. */
  reads: Record<string, string>;
  /** Whether extra pages next to this one (`idle.1.png`) belong to this sheet, so the writer removes the stale ones. */
  pagesOwned: boolean;
  /** The resolution the summary prints: `192x192 @2x (8 directions)`. */
  label: string;
  /** How many frames the atlas holds, undefined without one. */
  frames?: number;
  /** A trimmed sheet's bytes: the untrimmed image, and every page after the trim. */
  trim?: { before: number; after: number };
  /** The time the backend took to draw (and shoot) the sheet, in ms; 0 for a sheet served from the cache. */
  backendMs: number;
  /** True when the render cache served this sheet and nothing was drawn. */
  cached?: boolean;
}

/** The pages of each map a sheet carries. */
export interface SheetMaps {
  normal?: Uint8Array[];
  emissive?: Uint8Array[];
}

/** The render cache of a pass and what it needs to find a sheet in it: the keys, and the current value of each style-lock read. */
export interface RenderCaching {
  cache: RenderCache;
  keyer: Keyer;
}

/**
 * A session that opens when it is first asked to render, so a pass whose sheets are all served from the cache starts no
 * Vite server and no browser. `close` closes what was opened.
 */
export function lazySession(open: () => Promise<BackendSession>): BackendSession {
  let opened: Promise<BackendSession> | undefined;
  const session = () => (opened ??= open());
  return {
    render: async (request, context) => (await session()).render(request, context),
    renderGroup: async (request) => {
      const real = await session();
      if (!real.renderGroup) throw new SheetError('this backend cannot draw group sheets (--grid, --compact)');
      return real.renderGroup(request);
    },
    close: async () => {
      if (opened) await (await opened).close();
    },
  };
}

/** What a cache hit hands the exporter: the stored sheet as a `RenderedSheet`. */
function fromStored(stored: StoredSheet): RenderedSheet {
  let atlas: AtlasDocument | null = null;
  if (stored.atlas !== null) {
    const parsed = parseJson(stored.atlas, jsonValueSchema, 'the render cache');
    if (!parsed.ok) throw new SheetError(parsed.lines.join('\n'));
    atlas = parsed.value as AtlasDocument;
  }
  return {
    pages: stored.pages,
    ...(stored.maps ? { maps: stored.maps } : {}),
    format: stored.format,
    atlas,
    reads: stored.reads,
    pagesOwned: stored.pagesOwned,
    label: stored.label,
    ...(stored.frames !== undefined ? { frames: stored.frames } : {}),
    ...(stored.trim ? { trim: stored.trim } : {}),
    backendMs: 0,
    cached: true,
  };
}

/** The sheet under `key` whose reads of the lock still hold, or null. A cache that cannot be read is a miss, never a failure: it only saves time. */
async function lookup(caching: RenderCaching, key: string, stamp: LockStamp | null): Promise<RenderedSheet | null> {
  try {
    const stored = await caching.cache.get(key, readValueOf(stamp));
    return stored ? fromStored(stored) : null;
  } catch {
    return null;
  }
}

/** Stores a render under `key`; a cache that cannot be written leaves the export as it was. */
async function remember(caching: RenderCaching, key: string, rendered: RenderedSheet): Promise<void> {
  try {
    await caching.cache.put(key, {
      reads: rendered.reads,
      format: rendered.format,
      pages: rendered.pages,
      ...(rendered.maps ? { maps: rendered.maps } : {}),
      atlas: rendered.atlas === null ? null : JSON.stringify(rendered.atlas),
      pagesOwned: rendered.pagesOwned,
      label: rendered.label,
      ...(rendered.frames !== undefined ? { frames: rendered.frames } : {}),
      ...(rendered.trim ? { trim: rendered.trim } : {}),
    });
  } catch {
    // Nothing to do: the next run renders the sheet again.
  }
}

/**
 * Renders one sheet of a project into its pages and atlas, or returns it from the cache when one is given and holds it
 * (a hit has `cached: true` and `backendMs: 0`). A failed render is never stored. Throws `SheetError` for a sheet that declares something the
 * atlas cannot hold (an animation past its frames, `data` that does not fit, no frame at all), before anything is written.
 *
 * `lock` is what the project's style lock says now (`createLockStamp`, apps/cli/render/lock-hash.ts), read before anything else
 * and whether or not there is a cache: the atlas's `lockHash` comes from it (D-38), so a run with no cache, a miss and a hit write
 * the same atlas. With a cache, a sheet is stored with the reads it was drawn under and served only while they still hold.
 * Without `lock` the sheet is drawn and cached as if the project had none, which is right only for a project that has no lock.
 */
export async function renderSheet(session: BackendSession, request: RenderRequest, caching?: RenderCaching, lock?: LockSource): Promise<RenderedSheet> {
  // The lock is read before the sheet is looked up, outside the cache's "never fails" rule: a lock that cannot be read must stop the pass, not fall back to a hit.
  const stamp = (await lock?.()) ?? null;
  if (!caching) return drawSheet(session, request, stamp);
  const key = await caching.keyer.sheetKey(request).catch(() => null);
  const hit = key === null ? null : await lookup(caching, key, stamp);
  if (hit) return hit;
  return keep(caching, key, lock, stamp, await drawSheet(session, request, stamp));
}

/**
 * Gives a render the reads of the lock it was drawn under and stores it, unless the lock changed while it was drawn (then it is
 * stored under neither). A backend that reports its reads (the exact tokens and fields it read) is stored under them alone;
 * one that reports none is stored under the whole lock (`'*'`).
 */
async function keep(caching: RenderCaching, key: string | null, lock: LockSource | undefined, stamp: LockStamp | null, drawn: RenderedSheet): Promise<RenderedSheet> {
  const reads = Object.keys(drawn.reads).length ? drawn.reads : (stamp?.reads ?? {});
  const rendered = { ...drawn, reads };
  if (key === null) return rendered;
  const afterStamp = (await lock?.()) ?? null;
  const after = readValueOf(afterStamp);
  if (!stamp === !afterStamp && Object.entries(reads).every(([path, value]) => after(path) === value)) await remember(caching, key, rendered);
  return rendered;
}

/** The `lockHash` of an atlas: of the lock's version and of what the render read, which for a backend that reports none is the whole lock; undefined for a project with no lock. */
function lockHashOf(stamp: LockStamp | null, reported: Record<string, string>): string | undefined {
  if (!stamp) return undefined;
  return lockHashOfStamp({ version: stamp.version, reads: Object.keys(reported).length ? reported : stamp.reads });
}

/** A decoded picture as RGBA: a file with no alpha (the browser writes an opaque shot as RGB) is opaque everywhere. */
function rgbaOf(image: Decoded): Decoded {
  if (image.channels === 4) return image;
  const pixels = Buffer.alloc(image.width * image.height * 4, 255);
  for (let i = 0; i < image.width * image.height; i++) image.pixels.copy(pixels, i * 4, i * 3, i * 3 + 3);
  return { width: image.width, height: image.height, channels: 4, pixels };
}

/** The smaller of a PNG written with no row filters and with them: flat-coloured art often packs smaller plain, soft shading filtered. */
function smallestPng(width: number, height: number, pixels: Buffer): Buffer {
  const plain = encodePng(width, height, pixels, { filter: 'none', level: 9 });
  const filtered = encodePng(width, height, pixels, { filter: 'adaptive', level: 9 });
  return filtered.length < plain.length ? filtered : plain;
}

async function drawSheet(session: BackendSession, request: RenderRequest, stamp: LockStamp | null): Promise<RenderedSheet> {
  const started = Date.now();
  const lockMaps = lockMapsOf(stamp?.lock);
  const output = await session.render(request, lockMaps.normal || lockMaps.emissive ? { maps: { normal: lockMaps.normal, emissive: lockMaps.emissive } } : undefined);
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
  const lockHash = lockHashOf(stamp, output.reads);

  // The maps (atlas contract 3): the normal map came with the render, the emissive map is derived from the color picture and the lock's emissive tokens. A review render and a JPEG carry none.
  const wanted = options.mockup || ext !== 'png' ? null : meta.maps ?? null;
  let maps: SheetMaps | undefined;
  let mapImages: Companion[] = [];
  let mapKinds: ('normal' | 'emissive')[] = [];
  if (wanted) {
    if (options.noJson) throw new SheetError(`${request.sheet}: the sheet carries maps, and a map is named in the atlas: export it without --no-json, or declare \`maps: false\` on the sheet`);
    const color = decodePng(Buffer.from(output.image));
    if (color.channels !== 4) throw new SheetError(`${request.sheet}: the sheet's picture has no alpha, so it has no map to make`);
    const same = (map: Decoded, what: string) => {
      if (map.width !== color.width || map.height !== color.height || map.channels !== 4) throw new SheetError(`${request.sheet}: the ${what} map is ${map.width}x${map.height} and the sheet ${color.width}x${color.height}: a map has the size of its sheet`);
    };
    if (wanted.normal) {
      if (!output.normal) throw new SheetError(`${request.sheet}: the sheet carries a normal map and the renderer made none`);
      const normal = rgbaOf(decodePng(Buffer.from(output.normal)));
      same(normal, 'normal');
      // What the pass left unanswered gets the nearest surface's normal within the contour's reach (a few pixels at the sheet's scale), or the neutral one; outside the picture's mask the map is neutral.
      const mask = new Uint8Array(color.width * color.height);
      for (let i = 0; i < mask.length; i++) mask[i] = color.pixels[i * 4 + 3];
      normal.pixels = Buffer.from(finishNormalMap(normal.pixels, mask, { width: color.width, reach: normalSpreadReach(finalScale) }));
      mapKinds.push('normal');
      mapImages.push({ image: normal, fill: [128, 128, 255, 255] });
      // Always RGBA, opaque: a map is read by its size and its four channels, whatever the browser wrote.
      maps = { normal: [smallestPng(normal.width, normal.height, normal.pixels)] };
    }
    if (wanted.emissive) {
      if (lockMaps.emissiveHexes.length === 0) throw new SheetError(`${request.sheet}: the sheet carries an emissive map, and the style lock lists no \`palette.emissive\` token (a token of \`palette.tokens\`) to make it of`);
      const pixels = Buffer.from(deriveEmissive(color.pixels, color.width, color.height, lockMaps.emissiveHexes));
      // A sheet with nothing that glows has no emissive map: it would be a picture of nothing, and a texture to hold in memory.
      if (pixels.some((byte) => byte !== 0)) {
        mapKinds.push('emissive');
        mapImages.push({ image: { width: color.width, height: color.height, channels: 4, pixels }, fill: [0, 0, 0, 0] });
        maps = { ...maps, emissive: [smallestPng(color.width, color.height, pixels)] };
      }
    }
  }
  // What the sheet carries in the end, which the atlas lists.
  const carried: MapsWanted | undefined = maps ? { normal: maps.normal !== undefined, emissive: maps.emissive !== undefined } : undefined;

  const untrimmed = buildAtlas(output, request, undefined, lockHash, carried);
  if (untrimmed && options.trim && ext === 'png' && !options.noJson && (frameCount > 1 || directionCount > 1)) {
    const before = output.image.length;
    const cells = Object.entries(untrimmed.frames).map(([name, f]) => ({ name, x: f.x, y: f.y, width: f.width, height: f.height }));
    let trimmed: ReturnType<typeof trimSheet>;
    try {
      trimmed = trimSheet(decodePng(Buffer.from(output.image)), cells, options.maxPage ?? DEFAULT_MAX_PAGE, mapImages);
    } catch (err) {
      throw new SheetError(String((err as Error).message));
    }
    const pageNames = trimmed.pages.map((_, page) => pageFile(basename(sheetBase(request.sheet)), page, ext));
    let after = 0;
    pages = [];
    for (const image of trimmed.pages) {
      const bytes = smallestPng(image.width, image.height, image.pixels);
      pages.push(bytes);
      after += bytes.length;
    }
    // Each map is cut with the color's rectangles and written in as many pages, named like the color's.
    if (maps) maps = Object.fromEntries(mapKinds.map((kind, k) => [kind, trimmed.companions[k].map((page) => smallestPng(page.width, page.height, page.pixels))]));
    layout = { frames: trimmed.frames, pageNames, width: trimmed.pages[0].width, height: trimmed.pages[0].height };
    trimBytes = { before, after };
  }
  const atlas = layout ? buildAtlas(output, request, layout, lockHash, carried) : untrimmed;

  const sheetParts = [frameCount > 1 ? `${frameCount} frames` : '', directionCount > 1 ? `${directionCount} directions` : ''].filter(Boolean);
  const scaleLabel = finalScale !== 1 ? ` @${finalScale}x` : '';
  const label = `${meta.width * finalScale}x${meta.height * finalScale}${scaleLabel}${sheetParts.length ? ` (${sheetParts.join(', ')})` : ''}`;

  return {
    pages,
    ...(maps ? { maps } : {}),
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
export async function renderGroup(session: BackendSession, request: RenderGroupRequest, caching?: RenderCaching, lock?: LockSource): Promise<RenderedSheet> {
  const stamp = (await lock?.()) ?? null;
  if (!caching) return drawGroup(session, request, stamp);
  const key = await caching.keyer.groupKey(request).catch(() => null);
  const hit = key === null ? null : await lookup(caching, key, stamp);
  if (hit) return hit;
  return keep(caching, key, lock, stamp, await drawGroup(session, request, stamp));
}

async function drawGroup(session: BackendSession, request: RenderGroupRequest, stamp: LockStamp | null): Promise<RenderedSheet> {
  if (!session.renderGroup) throw new SheetError('this backend cannot draw group sheets (--grid, --compact)');
  const started = Date.now();
  const output = await session.renderGroup(request);
  const backendMs = Date.now() - started;
  const scale = output.scale;
  const { imageName } = groupTarget(request, output.format);
  const atlas = buildGroupAtlas(output, request, imageName, lockHashOf(stamp, output.reads));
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
