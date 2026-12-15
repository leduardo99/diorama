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
  /** The maps this sheet carries (VOL-02): its own `maps` field where it has one, else the project's default the request gave. Absent for a sheet with none. */
  maps?: MapsWanted | null;
}

/** Which maps a sheet or a project asks for: the normal map is drawn as a second pass of the sheet, the emissive map is derived from the color. */
export interface MapsWanted {
  normal: boolean;
  emissive: boolean;
}

/** What a session is told besides the request itself: the maps the project's style lock asks every sheet for (the sheet's own `maps` field overrides it). */
export interface RenderContext {
  maps?: MapsWanted;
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
  /** The normal map of the sheet as a PNG with the color image's size, drawn as a second pass of the same sheet; absent unless the sheet carries one. */
  normal?: Uint8Array;
  /**
   * Tokens and fields the render read of the style lock, by name; `{}` for a Chromium sheet, which the pipeline stamps with the whole
   * lock (`'*'`). A backend that reads exact tokens reports them here, and the atlas's `lockHash` is of those.
   */
  reads: Record<string, string>;
}

/** The project a backend opens: its folder from the repository root (`examples/soulkeeper`) and its name. */
export interface BackendProject {
  dir: string;
  name: string;
}

/** One lane's view of a backend. Renders one sheet at a time; `close` frees what the lane kept open. */
export interface BackendSession {
  render(request: RenderRequest, context?: RenderContext): Promise<BackendOutput>;
  /** Draws the sheets of a request into one image (`--grid`, `--compact`); a backend that cannot leaves it out. */
  renderGroup?(request: RenderGroupRequest): Promise<BackendOutput<GroupMeta>>;
  close(): Promise<void>;
}

export interface RenderBackend {
  readonly id: 'chromium';
  /** Names the renderer and its version, for the cache key that comes with the cache. */
  version(): Promise<string>;
  /** Opens a session. A backend starts what it needs (a browser, a server) on its first `open`, never before. */
  open(project: BackendProject): Promise<BackendSession>;
  /** Stops everything the sessions shared. */
  close(): Promise<void>;
}
