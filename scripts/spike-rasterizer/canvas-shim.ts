/**
 * Just enough of a DOM for a sheet to render without a browser: `document.createElement('canvas')` and `OffscreenCanvas`
 * over `@napi-rs/canvas`, and plain elements a sheet can `appendChild` a canvas to. The engine reaches a canvas in three
 * places (docs/ARCHITECTURE.md, the spike's section of 01-RESEARCH.md): `createCanvas` in packages/core/src/asset.ts
 * (`document.createElement('canvas')`, then `root.appendChild`), the scratch canvas of packages/rig/src/items.ts
 * (a DOM canvas, else an `OffscreenCanvas`) and `defaultCanvas` of packages/volume/src/scenery.ts (the same two, and a
 * `canvas` factory option that nothing in an export passes). All three work with the two constructors below.
 *
 * Nothing here is imported by the engine or the exporter: it exists only for scripts/spike-rasterizer/ (D-25).
 */

import { Canvas, createCanvas } from '@napi-rs/canvas';
import { batchContext } from './batch-context.js';

/** SPIKE_NAPI_MODE (set by render-napi.ts --mode): `batched` records the path segments of every shim canvas's 2D context. */
const mode = (): string => process.env.SPIKE_NAPI_MODE ?? 'plain';
const batched = (): boolean => mode() !== 'plain';

/** One wrapped context per canvas, so `getContext('2d')` returns the same object each time as the native one does. */
const wrappers = new WeakMap<object, unknown>();
function contextOf(canvas: Canvas, args: unknown[]): any {
  const native = (Object.getPrototypeOf(canvas).getContext as (...a: unknown[]) => unknown).apply(canvas, args);
  if (!batched() || !native || args[0] !== '2d') return native;
  let wrapped = wrappers.get(native as object);
  if (!wrapped) wrappers.set(native as object, (wrapped = batchContext(native as object)));
  return wrapped;
}

/**
 * `new Canvas()` of `@napi-rs/canvas` returns a native `CanvasElement`, not an instance of the subclass, so a method of the
 * subclass is never reached: the batching is installed on the canvas itself, and only when the backend asks for it.
 */
function batchContextsOf(canvas: Canvas): void {
  if (!batched()) return;
  Object.defineProperty(canvas, 'getContext', { value: (...args: unknown[]) => contextOf(canvas, args), configurable: true });
}

/** A canvas of `@napi-rs/canvas` with the one browser property a sheet sets on it, `style`. */
export class ShimCanvas extends Canvas {
  readonly tagName = 'CANVAS';
  style: Record<string, string> = {};
  constructor() {
    super();
    batchContextsOf(this);
  }
}

/** `new OffscreenCanvas(w, h)` of the browser, for the engine's fallback when there is no `document`. */
export class ShimOffscreenCanvas extends Canvas {
  constructor() {
    super();
    batchContextsOf(this);
  }
}

/** A `div`: it holds children, which is all the exporter's page asks of the elements around a sheet's canvases. */
export class ShimElement {
  readonly children: Array<ShimElement | ShimCanvas> = [];
  readonly style: Record<string, string> = {};
  className = '';
  id = '';
  constructor(readonly tagName: string) {}
  appendChild<T extends ShimElement | ShimCanvas>(child: T): T {
    this.children.push(child);
    return child;
  }
  replaceChildren(...nodes: Array<ShimElement | ShimCanvas>): void {
    this.children.length = 0;
    this.children.push(...nodes);
  }
  /** The canvases below this element, in document order (the only selector a sheet's page ever used is 'canvas'). */
  querySelectorAll(selector: string): ShimCanvas[] {
    if (selector !== 'canvas') throw new Error(`canvas-shim: querySelectorAll supports 'canvas' only, got "${selector}"`);
    return canvasesIn(this);
  }
}

export function canvasesIn(element: ShimElement): ShimCanvas[] {
  const found: ShimCanvas[] = [];
  for (const child of element.children) {
    if (child instanceof ShimCanvas) found.push(child);
    else found.push(...canvasesIn(child));
  }
  return found;
}

/** Defines `document`, `OffscreenCanvas` and `HTMLCanvasElement` on `globalThis`. `window` is left undefined on purpose: `paper` takes it as a sign of a browser. */
export function installShim(): void {
  const g = globalThis as Record<string, unknown>;
  g.document = {
    createElement(tag: string) {
      if (tag === 'canvas') return new ShimCanvas();
      return new ShimElement(tag);
    },
    fonts: { ready: Promise.resolve() },
  };
  g.OffscreenCanvas = ShimOffscreenCanvas;
  g.HTMLCanvasElement = ShimCanvas;
}

// --- the post-processing of apps/cli/runner.html, ported line for line ---------------------------------------------------

/** apps/cli/runner.html lines 49-54: the 4x4 Bayer matrix, each entry (v + 0.5) / 16. */
const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16));

type Context = ReturnType<Canvas['getContext']>;

/** apps/cli/runner.html lines 56-66: every pixel's alpha becomes 255 at or above the threshold (default 128), else 0. */
export function snapAlpha(ctx: NonNullable<Context>, canvas: Canvas, threshold = 128): void {
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  for (let i = 3; i < data.length; i += 4) {
    data[i] = data[i] >= threshold ? 255 : 0;
  }
  ctx.putImageData(imgData, 0, 0);
}

/** apps/cli/runner.html lines 68-85: the alpha of a partly transparent pixel becomes 255 or 0 by the Bayer matrix. */
export function bayerDitherAlpha(ctx: NonNullable<Context>, canvas: Canvas): void {
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    const bRow = BAYER_4X4[y % 4];
    for (let x = 0; x < w; x++) {
      const idx = rowOffset + x * 4 + 3;
      const a = data[idx];
      if (a === 0 || a === 255) continue;
      data[idx] = a / 255 >= bRow[x % 4] ? 255 : 0;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Lays the canvases of a rendered sheet out the way the exporter's page does and returns the sheet's pixels as a PNG.
 * Each cell holds exactly one canvas (what `defineAsset` makes); a cell with none or several is an error here, because
 * in the browser several `display: block` canvases stack downwards and a quiet guess would only look like a rasterizer
 * difference. A canvas is copied at its place at the device scale with no resampling, as the screenshot of the page does.
 */
export function composeSheet(
  cells: Array<{ x: number; y: number; width: number; height: number; element: ShimElement }>,
  size: { width: number; height: number },
  background: string,
): Buffer {
  const sheet = createCanvas(size.width, size.height);
  const ctx = sheet.getContext('2d');
  if (background !== 'transparent') {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, size.width, size.height);
  }
  for (const cell of cells) {
    const canvases = canvasesIn(cell.element);
    if (canvases.length !== 1) throw new Error(`canvas-shim: a cell holds ${canvases.length} canvases, one is expected`);
    ctx.save();
    ctx.beginPath();
    ctx.rect(cell.x, cell.y, cell.width, cell.height);
    ctx.clip();
    ctx.drawImage(canvases[0], cell.x, cell.y);
    ctx.restore();
  }
  return sheet.toBuffer('image/png');
}
