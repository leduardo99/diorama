/**
 * One sheet rendered in a piscina worker thread with `@napi-rs/canvas`: the work of apps/cli/runner.html (`render()`) and of
 * the exporter's `exportSingleAsset` (apps/cli/export.ts) without a browser. It imports the sheet module by path as the
 * runner does, draws every cell of the sheet at the scale the sheet declares, lays the cells out, and returns the PNG and the
 * atlas the exporter would write. The pixel post-processing is canvas-shim.ts's port of the runner's.
 *
 * The layout and the atlas keys follow `exportSingleAsset` (without `--trim`, which the spike leaves out).
 */

import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { threadId } from 'node:worker_threads';
import { type ShimElement, ShimElement as Element, bayerDitherAlpha, canvasesIn, composeSheet, installShim, snapAlpha } from './canvas-shim.js';

installShim();

const ROOT = resolve(import.meta.dirname, '..', '..');

export interface RenderTask {
  /** The project folder from the repository root, `examples/soulkeeper`. */
  dir: string;
  /** The sheet, as a path under sheets/ without the extension. */
  sheet: string;
}

export interface RenderOutput {
  png: Buffer;
  /** The atlas the exporter writes next to the PNG, or null for a sheet of one cell and no data. */
  atlas: Record<string, unknown> | null;
  /** The time to import the sheet, draw it and encode it, in this worker. */
  renderMs: number;
  threadId: number;
}

interface Asset {
  name?: string;
  width?: number;
  height?: number;
  scale?: number;
  frames?: number;
  directions?: number;
  fps?: number;
  format?: string;
  background?: string;
  antialiasing?: string;
  alphaThreshold?: number;
  animations?: Record<string, number[]> | null;
  pivot?: { x: number; y: number } | null;
  data?: unknown;
  render(root: ShimElement, context: Record<string, unknown>): Promise<void>;
}

/** apps/cli/runner.html lines 150-152. */
const DIRECTION_NAMES: Record<number, string[]> = { 1: ['S'], 4: ['S', 'W', 'N', 'E'], 8: ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'] };

export default async function renderSheet({ dir, sheet }: RenderTask): Promise<RenderOutput> {
  const started = performance.now();
  const mod = (await import(pathToFileURL(resolve(ROOT, dir, 'sheets', `${sheet}.ts`)).href)) as { default?: Asset; asset?: Asset };
  const asset = mod.default || mod.asset;
  if (!asset || typeof asset.render !== 'function') throw new Error(`sheet ${sheet} must export an asset as default`);

  // apps/cli/runner.html lines 118-128 (declaredSize), then 134-148.
  const width = Number(asset.width) || 256;
  const height = Number(asset.height) || 256;
  const scale = Number(asset.scale) || 1;
  const frameCount = Math.max(1, Number(asset.frames) || 1);
  const directionCount = Math.max(1, Math.floor(Number(asset.directions) || 1));
  const totalWidth = width * frameCount;
  const totalHeight = height * directionCount;
  const format = asset.format || 'png';
  if (format !== 'png') throw new Error(`sheet ${sheet}: the spike renders PNG sheets only`);
  const background = asset.background ?? 'transparent';
  const directionNames = Array.from({ length: directionCount }, (_, d) => DIRECTION_NAMES[directionCount]?.[d] ?? `D${d}`);
  const facingOf = (d: number) => Math.PI / 2 + (d * 2 * Math.PI) / directionCount;

  const project = basename(dir);
  const root = new Element('div');
  const cells: Array<{ x: number; y: number; width: number; height: number; element: ShimElement }> = [];
  const contextFor = (d: number, f: number) => ({
    width,
    height,
    scale,
    format,
    project,
    sourcePath: `${sheet}.ts`,
    preview: false,
    resolveResource: (rel: string) => `/${dir}/src/${rel.replace(/^\//, '')}`,
    frameIndex: f,
    frameCount,
    direction: d,
    directionCount,
    facing: facingOf(d),
    directionName: directionNames[d],
  });

  // apps/cli/runner.html lines 162-212: a cell per frame and direction, row 0 the first direction, each cell rendered in turn.
  const multi = frameCount > 1 || directionCount > 1;
  if (multi) {
    for (let d = 0; d < directionCount; d++) {
      for (let f = 0; f < frameCount; f++) {
        const frameCell = new Element('div');
        root.appendChild(frameCell);
        await asset.render(frameCell, contextFor(d, f));
        cells.push({ x: Math.round(f * width * scale), y: Math.round(d * height * scale), width: Math.round(width * scale), height: Math.round(height * scale), element: frameCell });
      }
    }
  } else {
    await asset.render(root, contextFor(0, 0));
    cells.push({ x: 0, y: 0, width: Math.round(width * scale), height: Math.round(height * scale), element: root });
  }

  // apps/cli/runner.html lines 217-231: the page's own post-processing of every canvas. (defineAsset already applies the
  // same edge mode when it renders, so this pass finds the alpha already 0 or 255; it is kept because the page does it.)
  if (asset.antialiasing === 'none' || asset.antialiasing === 'dither') {
    for (const canvas of canvasesIn(root)) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (asset.antialiasing === 'none') snapAlpha(ctx, canvas, asset.alphaThreshold ?? 128);
        else bayerDitherAlpha(ctx, canvas);
      }
    }
  }

  const png = composeSheet(cells, { width: Math.round(totalWidth * scale), height: Math.round(totalHeight * scale) }, background);

  // apps/cli/export.ts, the atlas of exportSingleAsset without --trim.
  let atlas: Record<string, unknown> | null = null;
  if (multi || asset.data) {
    const frames: Record<string, unknown> = {};
    for (let d = 0; d < directionCount; d++) {
      for (let f = 0; f < frameCount; f++) {
        const frameName = directionCount > 1 ? `${directionNames[d]}_${f}` : `frame_${f}`;
        frames[frameName] = {
          x: Math.round(f * width * scale),
          y: Math.round(d * height * scale),
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          logical: { x: f * width, y: d * height, width, height },
          ...(directionCount > 1 ? { direction: directionNames[d], frame: f } : {}),
        };
      }
    }
    atlas = {
      meta: {
        project,
        mode: directionCount > 1 ? 'directions' : 'strip',
        frameCount,
        ...(directionCount > 1
          ? {
              directions: directionNames,
              directionFacings: directionNames.map((_, d) => facingOf(d)),
              directionOrder: 'row 0 faces the camera (S); each next row turns clockwise on screen',
            }
          : {}),
        ...(asset.pivot ? { pivot: { x: Math.round(asset.pivot.x * scale), y: Math.round(asset.pivot.y * scale), logical: asset.pivot } } : {}),
        ...(asset.data ? { data: asset.data } : {}),
        frameWidth: Math.round(width * scale),
        frameHeight: Math.round(height * scale),
        fps: Number(asset.fps) || 5,
        width: totalWidth * scale,
        height: totalHeight * scale,
        scale,
        format,
        image: `${sheet.split('/').at(-1)}.png`,
        ...(asset.animations ? { animations: asset.animations } : {}),
      },
      frames,
    };
  }
  return { png, atlas, renderMs: Math.round(performance.now() - started), threadId };
}
