/**
 * The seam between the exporter and whatever draws a sheet (REND-01). A `RenderBackend` is a way to turn a sheet of a
 * project into an image and the facts the atlas needs; the exporter never asks how. Chromium (apps/cli/render/backends/
 * chromium.ts) is the first. A backend is opened per project and hands out sessions, one per export lane; a session
 * renders one sheet at a time and returns BYTES (never a path), so the pipeline (apps/cli/render/render-sheet.ts) owns
 * everything after the picture: the atlas, the trim, the cache that comes next, and the write.
 *
 * This is the only `RenderBackend` interface of the repository (the spike's benchmark harness is `SpikeBackend`).
 */

import type { RenderGroupRequest, RenderRequest } from '@diorama/schema';

export type { RenderGroupRequest, RenderRequest };

export type ImageFormat = 'png' | 'jpeg';

/** The sheet itself failed: its module, its render or its declaration. Trying it again would fail the same way. */
export class SheetError extends Error {}

/** What a backend reports about a sheet it drew (the runner's metadata): the cell, the frames and directions, the data. */
export interface SheetMeta {
  /** The whole sheet's width and height, in logical px. */
  width: number;
  height: number;
  format: ImageFormat;
  quality: number;
  scale: number;
  background: string;
  name?: string;
  frameCount?: number;
  frameWidth?: number;
  frameHeight?: number;
  fps?: number;
  animations?: Record<string, number[]> | null;
  directionCount?: number;
  directionNames?: string[];
  directionFacings?: number[];
  pivot?: { x: number; y: number } | null;
  data?: Record<string, unknown> | null;
}

/** What a backend reports about a group sheet (`--grid`, `--compact`): where each member went. */
export interface GroupMeta {
  width: number;
  height: number;
  cols?: number;
  rows?: number;
  gap: number;
  mode: 'grid' | 'compact';
  frames: Record<string, { x: number; y: number; width: number; height: number }>;
}

/** One render: the image, the format and device scale it was shot at, what it reports, and what it read (empty until the style lock). */
export interface BackendOutput<Meta = SheetMeta> {
  image: Uint8Array;
  format: ImageFormat;
  /** The device scale the image was drawn at: the request's, else the sheet's own. */
  scale: number;
  meta: Meta;
  /**
   * Tokens and fields the render read of the style lock, by name; `{}` for a Chromium sheet, which the pipeline stamps with the whole
   * lock (`'*'`). A backend that reads exact tokens reports them here, and the atlas's `lockHash` is of those.
   */
  reads: Record<string, string>;
  /**
   * Set only by a pixel backend (D-31, D-39): the image is pixel art, to be sampled with `nearest` and shown at a whole-number
   * `displayScale`, with `padding` transparent pixels around each cell. Its sheet has an atlas even when it is one image.
   */
  pixel?: PixelFacts;
}

/** What a pixel render tells a player about how to show the image (`meta.displayScale`, `meta.padding`). */
export interface PixelFacts {
  /** The whole-number scale the sheet is meant to be shown at. */
  displayScale: number;
  /** Transparent pixels around each cell, in art pixels (before the scale the image was drawn at); the atlas writes it in image pixels. */
  padding: number;
}

/** The project a backend opens: its folder from the repository root (`examples/soulkeeper`) and its name. */
export interface BackendProject {
  dir: string;
  name: string;
}

/** One lane's view of a backend. Renders one sheet at a time; `close` frees what the lane kept open. */
export interface BackendSession {
  render(request: RenderRequest): Promise<BackendOutput>;
  /** Draws the sheets of a request into one image (`--grid`, `--compact`); a backend that cannot leaves it out. */
  renderGroup?(request: RenderGroupRequest): Promise<BackendOutput<GroupMeta>>;
  close(): Promise<void>;
}

export interface RenderBackend {
  readonly id: 'chromium' | 'pixel';
  /** Names the renderer and its version, for the cache key that comes with the cache. */
  version(): Promise<string>;
  /** Opens a session. A backend starts what it needs (a browser, a server) on its first `open`, never before. */
  open(project: BackendProject): Promise<BackendSession>;
  /** Stops everything the sessions shared. */
  close(): Promise<void>;
}
