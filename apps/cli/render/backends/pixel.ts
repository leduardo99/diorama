/**
 * The pixel backend (PIX-01, PIX-03, D-39, D-40): the second `RenderBackend`. A sheet of a pixel project is drawn in a worker thread
 * with no browser and no server: the worker imports the sheet, draws each frame and direction into a buffer of palette indices
 * (apps/cli/render/backends/pixel-worker.ts), and this file checks what came back, replicates it by a whole-number scale when asked,
 * and encodes an 8-bit indexed PNG (`encodeIndexedPng`: PLTE, and a one-byte tRNS that makes index 0 clear). The sheet always gets an
 * atlas, with `filter: 'nearest'`, the lock's `displayScale` and the clear `padding` around each cell.
 *
 * One fresh worker per sheet, terminated after it: the project's code is never imported into this process, so a module graph that
 * is stale after an edit cannot be served (Pitfall 6).
 *
 * A pixel sheet reports exact reads of the style lock (LOCK-03, D-38): the tokens and fields its drawing read, what the backend itself
 * read to draw and describe it (the lock's `version`, `pixel.exportScale` unless a scale was asked for, `pixel.displayScale`) and which
 * of the colors it uses come first in the lock (the PNG lists them in that order). Editing anything else in the lock changes neither the
 * sheet's cache entry nor its atlas.
 */

import { Worker } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStyleLock, type StyleLock } from '@diorama/schema';
import { encodeIndexedPng } from '../../png.js';
import { lockValueAt, orderPath } from '../lock-hash.js';
import {
  SheetError,
  type BackendOutput, type BackendProject, type BackendSession, type RenderBackend, type RenderRequest, type SheetMeta,
} from '../backend.js';

/** The clear pixels around each cell of a pixel sheet (D-40, the plan's own choice): a scaled cell never bleeds into its neighbour. */
export const PIXEL_PADDING = 1;

/** Drawing a sheet once its worker has started. */
const RENDER_TIMEOUT_MS = 45_000;

/** The most colors a pixel sheet holds besides the clear one. */
const MAX_COLORS = 255;

/** The most paths of the lock a drawing may report, and the longest one: more is a loop that names tokens without end. */
const MAX_READS = 4096;
const MAX_READ_PATH = 512;

/** What the main thread tells a worker: the sheet to import and the padding to lay around each cell. */
export interface PixelWorkerInput {
  /** The sheet's absolute path. */
  file: string;
  /** The sheet as the project names it, for messages: `props/crate.ts`. */
  sheet: string;
  padding: number;
}

/** A color of the sheet's palette: the token that names it and its bytes. */
export interface PixelWorkerColor {
  token: string;
  rgb: [number, number, number];
}

/** What a worker posts back: the sheet's indices and colors and what the asset declared, or the reason it could not draw. */
export type PixelWorkerMessage =
  | {
      ok: true;
      width: number;
      height: number;
      /** The sheet's indices, row after row: 0 is clear, `n` is `colors[n - 1]`. */
      indices: Uint8Array;
      colors: PixelWorkerColor[];
      /** The paths of the style lock the drawing read, such as `palette.tokens.skin.2` or `pixel.size`. */
      reads: string[];
      asset: {
        id?: string;
        name?: string;
        cellWidth: number;
        cellHeight: number;
        frames: number;
        fps?: number;
        animations?: Record<string, number[]>;
        directions: number;
        pivot: { x: number; y: number };
        data?: Record<string, unknown>;
        /** The asset declared `outline: false`: the lock must hold an override for it (D-06, D-10). */
        outlineOff?: boolean;
      };
    }
  | { ok: false; error: string };

export interface PixelBackendOptions {
  /** The repository root: a project's `dir` is relative to it. Default: the current folder. */
  rootDir?: string;
  /** How long a sheet may take to draw before its worker is terminated, in ms. Default 45 s. */
  timeoutMs?: number;
}

/** The backend, with the start timings the exporter prints (always 0: nothing starts but a worker for each sheet). */
export interface PixelBackend extends RenderBackend {
  readonly id: 'pixel';
  readonly timings: { server: number; browser: number };
}

const DIRECTION_NAMES: Record<number, string[]> = { 1: ['S'], 4: ['S', 'W', 'N', 'E'], 8: ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'] };

const WORKER_FILE = fileURLToPath(new URL('./pixel-worker.ts', import.meta.url));
const TSX = import.meta.resolve('tsx');

/** Runs one sheet in a fresh worker and ends it, however it ends. */
function drawInWorker(input: PixelWorkerInput, timeoutMs: number): Promise<PixelWorkerMessage> {
  return new Promise((settle, reject) => {
    const worker = new Worker(WORKER_FILE, { execArgv: ['--import', TSX], workerData: input });
    let done = false;
    const finish = (then: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      then();
    };
    const timer = setTimeout(() => finish(() => reject(new SheetError(`${input.sheet}: drawing the sheet timed out after ${timeoutMs / 1000} s`))), timeoutMs);
    worker.once('message', (message: PixelWorkerMessage) => finish(() => settle(message)));
    worker.once('error', (err: Error) => finish(() => reject(new SheetError(`${input.sheet}: ${err.message}`))));
    worker.once('exit', (code) => finish(() => reject(new SheetError(`${input.sheet}: the pixel worker stopped (exit ${code}) before it returned the sheet`))));
  });
}

/** Whether a pattern of an override's `target` names the asset: `*` is any run of characters but a slash, `**` any run at all, `?` one character. */
export function targetMatches(pattern: string, id: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*|\*|\?/g, (wild) => (wild === '**' ? '.*' : wild === '*' ? '[^/]*' : '[^/]'));
  return new RegExp(`^${source}$`).test(id);
}

/**
 * D-06, D-10: an asset leaves the outline rule of the lock only through an override recorded in it: an entry of `overrides` for the
 * asset (its id, or a glob that matches it), with `field` `outline` and a reason. The reason is required by the lock's schema and is
 * checked here to say something. Without the entry the export of the sheet fails and the message says how to record it.
 */
function requireOutlineOverride(lock: StyleLock, sheet: string, id: string): void {
  const found = lock.overrides.some((o) => o.field === 'outline' && o.reason.trim() !== '' && targetMatches(o.target, id));
  if (found) return;
  throw new SheetError(
    `${sheet}: this asset switched the outline pass off (outline: false), and an asset leaves the lock only through an override with a reason (D-06): ` +
      `add { "target": "${id}", "field": "outline", "value": false, "reason": "<why this asset draws its outline by hand>" } to "overrides" in style.lock.json`,
  );
}

const whole = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * What came from a worker is data from the project's code: it is checked before it is encoded (T-02-22), the dimensions against
 * the indices, every index against the palette, every color against a byte, so a broken sheet is a SheetError and not a broken file.
 */
function validated(sheet: string, message: PixelWorkerMessage): Extract<PixelWorkerMessage, { ok: true }> {
  if (!message.ok) throw new SheetError(`${sheet}: ${message.error}`);
  const { width, height, indices, colors, asset, reads } = message;
  const bad = (what: string) => new SheetError(`${sheet}: the pixel worker returned ${what}`);
  if (!whole(width, 1, 65535) || !whole(height, 1, 65535)) throw bad(`a ${String(width)}x${String(height)} sheet`);
  if (!(indices instanceof Uint8Array) || indices.length !== width * height) throw bad(`${indices?.length} indices for a ${width}x${height} sheet`);
  if (!Array.isArray(colors) || colors.length > MAX_COLORS) throw bad('a palette of more than 255 colors');
  if (!Array.isArray(reads) || reads.length > MAX_READS || reads.some((path) => typeof path !== 'string' || path.length === 0 || path.length > MAX_READ_PATH)) throw bad('a list of reads of the style lock that is not a list of short paths');
  for (const color of colors) {
    if (!Array.isArray(color.rgb) || color.rgb.length !== 3 || !color.rgb.every((v) => whole(v, 0, 255))) throw bad(`a color of token "${String(color.token)}" that is not a red, green and blue byte`);
  }
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] > colors.length) throw bad(`the index ${indices[i]} at pixel ${i}, past the ${colors.length} colors of the palette`);
  }
  if (!asset || !whole(asset.cellWidth, 1, 65535) || !whole(asset.cellHeight, 1, 65535) || !whole(asset.frames, 1, 65535) || !whole(asset.directions, 1, 65535)) throw bad('a cell, frame or direction count that is not a whole number');
  if (width !== asset.frames * (asset.cellWidth + 2 * PIXEL_PADDING) || height !== asset.directions * (asset.cellHeight + 2 * PIXEL_PADDING)) throw bad(`a ${width}x${height} sheet that does not fit its ${asset.frames} frames and ${asset.directions} directions`);
  if (asset.outlineOff !== undefined && typeof asset.outlineOff !== 'boolean') throw bad('an outline declaration that is not true or false');
  return message;
}

/** The sheet's indices with every pixel repeated `scale` times across and down. */
function replicated(indices: Uint8Array, width: number, height: number, scale: number): Uint8Array {
  if (scale === 1) return indices;
  const out = new Uint8Array(indices.length * scale * scale);
  const stride = width * scale;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = indices[y * width + x];
      if (index === 0) continue;
      for (let dy = 0; dy < scale; dy++) out.fill(index, (y * scale + dy) * stride + x * scale, (y * scale + dy) * stride + (x + 1) * scale);
    }
  }
  return out;
}

/**
 * The exact read-set of a drawn sheet: each path the drawing read and each the backend read, with its value in the lock the sheet was
 * drawn from (`lockValueAt`, the resolver the cache uses to check it). A path that is not a field of the lock is a SheetError: the
 * entry could never be told from a stale one.
 */
function readsOf(lock: unknown, sheet: string, readsExportScale: boolean, drawn: Extract<PixelWorkerMessage, { ok: true }>): Record<string, string> {
  const paths = new Set(drawn.reads);
  paths.add('version');
  paths.add('pixel.displayScale');
  if (readsExportScale) paths.add('pixel.exportScale');
  paths.add(orderPath(drawn.colors.map((color) => color.token)));
  if (drawn.asset.outlineOff === true) paths.add('overrides');
  const reads: Record<string, string> = {};
  for (const path of paths) {
    const value = lockValueAt(lock, path);
    if (value === undefined) throw new SheetError(`${sheet}: the drawing read "${path}", which is not a field of the style lock`);
    reads[path] = value;
  }
  return reads;
}

class PixelSession implements BackendSession {
  constructor(private rootDir: string, private project: BackendProject, private timeoutMs: number) {}

  async render(request: RenderRequest): Promise<BackendOutput> {
    const options = request.options;
    if (options.format === 'jpeg') throw new SheetError(`${request.sheet}: a pixel sheet is a PNG: JPEG would blur its colors (drop --format=jpeg)`);
    if (options.scale !== undefined && !(Number.isInteger(options.scale) && options.scale >= 1)) {
      throw new SheetError(`${request.sheet}: a pixel sheet exports at a whole-number scale (1, 2, 3, ...), got ${options.scale}: a fractional scale would blur its pixels`);
    }

    const projectDir = resolve(this.rootDir, this.project.dir);
    const { lock, raw } = await this.lock(projectDir, request.sheet);
    const sheetsDir = resolve(projectDir, 'sheets');
    const file = resolve(sheetsDir, request.sheet);
    if (relative(sheetsDir, file).split(sep)[0] === '..') throw new SheetError(`${request.sheet}: a sheet is a file under ${this.project.dir}/sheets/`);

    const drawn = validated(request.sheet, await drawInWorker({ file, sheet: request.sheet, padding: PIXEL_PADDING }, this.timeoutMs));
    const scale = options.scale ?? lock.pixel!.exportScale;
    const image = encodeIndexedPng(drawn.width * scale, drawn.height * scale, replicated(drawn.indices, drawn.width, drawn.height, scale), drawn.colors.map((c) => c.rgb));

    const asset = drawn.asset;
    if (asset.outlineOff === true) requireOutlineOverride(lock, request.sheet, asset.id ?? request.sheet.replace(/\.[cm]?[jt]s$/, ''));
    const names = DIRECTION_NAMES[asset.directions] ?? Array.from({ length: asset.directions }, (_, d) => `D${d}`);
    const meta: SheetMeta = {
      width: drawn.width,
      height: drawn.height,
      format: 'png',
      quality: 90,
      scale,
      background: 'transparent',
      ...(asset.name !== undefined ? { name: asset.name } : {}),
      frameCount: asset.frames,
      frameWidth: asset.cellWidth,
      frameHeight: asset.cellHeight,
      ...(asset.fps !== undefined ? { fps: asset.fps } : {}),
      animations: asset.animations ?? null,
      directionCount: asset.directions,
      directionNames: names,
      directionFacings: names.map((_, d) => Math.PI / 2 + (d * 2 * Math.PI) / asset.directions),
      pivot: asset.pivot,
      data: asset.data ?? null,
    };
    return { image, format: 'png', scale, meta, reads: readsOf(raw, request.sheet, options.scale === undefined, drawn), pixel: { displayScale: lock.pixel!.displayScale, padding: PIXEL_PADDING } };
  }

  /** The project's style lock, checked by the schema before anything is drawn: a pixel sheet is drawn from a lock that fits it. */
  private async lock(projectDir: string, sheet: string): Promise<{ lock: StyleLock; raw: unknown }> {
    let text: string;
    try {
      text = await readFile(resolve(projectDir, 'style.lock.json'), 'utf8');
    } catch {
      throw new SheetError(`${sheet}: a pixel project has a style.lock.json at its root (npm run new-project -- <name> --direction pixel starts one)`);
    }
    const parsed = parseStyleLock(text, `${this.project.dir}/style.lock.json`);
    if (!parsed.ok) throw new SheetError(`${sheet}: the style lock does not fit its schema:\n${parsed.lines.join('\n')}`);
    if (!parsed.value.pixel) throw new SheetError(`${sheet}: the style lock has no pixel block (size, colors, exportScale, displayScale)`);
    return { lock: parsed.value, raw: JSON.parse(text) as unknown };
  }

  async close(): Promise<void> {}
}

/** The pixel backend. It starts nothing: each sheet gets a worker of its own. */
export function pixelBackend(options: PixelBackendOptions = {}): PixelBackend {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const timeoutMs = options.timeoutMs ?? RENDER_TIMEOUT_MS;
  return {
    id: 'pixel',
    timings: { server: 0, browser: 0 },
    async version() {
      // The encoded bytes depend on the zlib that deflated them, so it is part of what a cached image was made by.
      return `pixel 1 (indexed PNG, zlib ${process.versions.zlib}) on ${process.platform}-${process.arch}`;
    },
    async open(project) {
      return new PixelSession(rootDir, project, timeoutMs);
    },
    async close() {},
  };
}
