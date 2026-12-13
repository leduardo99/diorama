/**
 * The pixel backend's worker (PIX-01, Pitfall 6): started fresh for one sheet and terminated after it, so the sheet's module graph is
 * always read from the disk as it is now and an edit to the project's `src/` is never missed. It imports the sheet through tsx,
 * draws every frame of every direction into its own cell buffer, lays the cells out in one sheet buffer with `padding` clear pixels
 * around each, and posts back the indices, the colors the sheet uses in the order the style lock declares them, and the paths of the
 * style lock the drawing read (`PixelAsset.reads`, LOCK-03): the backend turns them into the sheet's exact read-set.
 *
 * It runs the project's code, and posts only data. What it posts is checked again by the backend before it is encoded.
 */

import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { IndexedBuffer, isPixelAsset } from '@diorama/pixel';
import type { PixelWorkerColor, PixelWorkerInput, PixelWorkerMessage } from './pixel.js';

/** Copies a cell into the sheet buffer at `(x, y)`. */
function blit(sheet: IndexedBuffer, cell: IndexedBuffer, x: number, y: number): void {
  for (let row = 0; row < cell.height; row++) sheet.data.set(cell.data.subarray(row * cell.width, (row + 1) * cell.width), (y + row) * sheet.width + x);
}

async function render(input: PixelWorkerInput): Promise<PixelWorkerMessage> {
  const loaded: Record<string, unknown> = await import(pathToFileURL(input.file).href);
  const asset = loaded.default ?? loaded.asset;
  if (!asset) throw new Error(`${input.sheet} must export a pixel asset as its default export (export default definePixelAsset({ ... }))`);
  if (!isPixelAsset(asset)) throw new Error(`${input.sheet} exports something that is not a pixel asset: a sheet of a pixel project exports definePixelAsset({ ... }) of @diorama/pixel`);

  const pad = input.padding;
  const cellWidth = asset.width + 2 * pad;
  const cellHeight = asset.height + 2 * pad;
  const sheet = new IndexedBuffer(asset.frames * cellWidth, asset.directions * cellHeight);
  for (let direction = 0; direction < asset.directions; direction++) {
    for (let frame = 0; frame < asset.frames; frame++) blit(sheet, asset.renderCell(frame, direction), frame * cellWidth + pad, direction * cellHeight + pad);
  }

  // What the drawing read of the lock, taken before this file looks at the palette itself (which would count as reading all of it).
  const reads = asset.reads();

  // The sheet's palette is the colors it uses, in the lock's order: an unused or reordered token elsewhere in the lock moves none of its indices.
  const used = new Uint8Array(asset.palette.size + 1);
  for (const index of sheet.data) {
    if (index > asset.palette.size) throw new Error(`${input.sheet} drew palette index ${index} straight into the buffer, past the ${asset.palette.size} tokens of the lock: draw with the token names`);
    used[index] = 1;
  }
  const remap = new Uint8Array(asset.palette.size + 1);
  const colors: PixelWorkerColor[] = [];
  for (let index = 1; index <= asset.palette.size; index++) {
    if (!used[index]) continue;
    colors.push({ token: asset.palette.nameOf(index), rgb: [...asset.palette.rgb[index - 1]] as PixelWorkerColor['rgb'] });
    remap[index] = colors.length;
  }
  const indices = new Uint8Array(sheet.data.length);
  for (let i = 0; i < indices.length; i++) indices[i] = remap[sheet.data[i]];

  return {
    ok: true,
    width: sheet.width,
    height: sheet.height,
    indices,
    colors,
    reads,
    asset: {
      id: asset.id,
      name: asset.name,
      cellWidth: asset.width,
      cellHeight: asset.height,
      frames: asset.frames,
      fps: asset.fps,
      animations: asset.animations,
      directions: asset.directions,
      pivot: asset.pivot,
      data: asset.data,
      outlineOff: asset.outlineOff,
    },
  };
}

if (!isMainThread && parentPort) {
  const port = parentPort;
  render(workerData as PixelWorkerInput).then(
    (message) => port.postMessage(message),
    (err: unknown) => port.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies PixelWorkerMessage),
  );
}
