/**
 * A pixel asset (PIX-01, D-03, D-09): `definePixelAsset` takes the project's style lock, the size of one cell and a `render` that
 * draws into an `IndexedBuffer` with token names and whole numbers. It is the pixel counterpart of `defineAsset` in `@diorama/core`,
 * and it needs no browser: the pixel backend (apps/cli/render/backends/pixel.ts) calls `renderCell` for each frame and direction
 * and lays the cells out in the sheet.
 *
 * The lock is the JSON itself (`import lock from '../style.lock.json' with { type: 'json' }`), so TypeScript keeps the names of its
 * tokens: a token deleted from the lock is a type error where a drawing names it, and a name that is not in the lock throws at run time.
 */

import { createRng, type Rng } from '@diorama/core/random';
import { IndexedBuffer } from './buffer.js';
import { paletteOf, type Palette, type PaletteSource, type ReadRecorder } from './palette.js';
import { createDrawing, type Drawing } from './primitives.js';
import { outline, type OutlineRule } from './outline.js';
import { shadeByNormal, type NormalAt, type ShadeRegion } from './shade.js';
import { dither, type DitherRegion } from './dither.js';
import { clipData, layoutClips, type PixelClipFrame, type PixelClipInput } from './clips.js';
import { translate } from './transform.js';
import type { LightSource } from './light.js';

/** What a pixel asset may read of a style lock besides its tokens: the lock is the JSON itself, so every field here is optional. */
export interface StyleSource extends PaletteSource {
  palette: PaletteSource['palette'] & { ramps?: Record<string, readonly string[]> };
  pixel?: { size?: number };
  outline?: { mode?: string; token?: string };
  light?: LightSource;
  facings?: number;
}

/**
 * The lock fields a drawing may read (D-38). Each is read through a getter that writes the field into the sheet's read-set, so
 * editing a field the sheet never read leaves its cache entry, its atlas and its manifest entry as they were.
 */
export interface PixelStyle {
  /** `pixel.size` of the lock: the character height preset, 16, 32 or 48. */
  readonly size: number | undefined;
  /** `outline` of the lock: the mode and, for `single`, the token that colors it. */
  readonly outline: StyleSource['outline'];
  /** `light` of the lock: a direction or a vector. */
  readonly light: StyleSource['light'];
  /** `palette.ramps` of the lock: token names from dark to light, by ramp name. Reading it reads every ramp. */
  readonly ramps: Record<string, readonly string[]>;
  /** `facings` of the lock: 4 or 8, undefined when the lock leaves it to the default. */
  readonly facings: number | undefined;
}

/** The token names a lock has, as a union of string literals when the lock is a JSON import. */
export type TokenName<L extends PaletteSource> = Extract<keyof L['palette']['tokens'], string>;

/** What `render` is given for one cell: the drawing calls, the buffer and palette they paint into, and where the cell is in the sheet. */
export interface PixelContext<T extends string = string> extends Drawing<T> {
  /** The cell's buffer, `width` by `height`: index 0 is transparent. */
  readonly buffer: IndexedBuffer;
  readonly palette: Palette;
  /** The style lock's fields a drawing may read besides its tokens (`size`, `outline`, `light`, `facings`). */
  readonly style: PixelStyle;
  readonly width: number;
  readonly height: number;
  /** The frame being drawn, from 0 to `frameCount - 1` (0 for a single image). In a clip it is the frame of the clip, and in a still state 0. */
  readonly frame: number;
  readonly frameCount: number;
  /** The frame as a fraction of the strip, `frame / frameCount`, from 0 up to but not including 1. In a clip it is the fraction of the clip. */
  readonly t: number;
  /** The clip being drawn (`name`, `frame`, `frames` and `t`), or undefined for a still state and for an asset with no clips. */
  readonly clip: PixelClipFrame | undefined;
  /** The still state being drawn, or undefined for a frame of a clip and for an asset with no states. */
  readonly state: string | undefined;
  /** Draws the still state `name` into this cell: how the first and last frame of a transition are the stills it joins, pixel for pixel. */
  drawState(name: string): void;
  /** The direction (row) being drawn, from 0 to `directionCount - 1`: row 0 faces the camera and each next row turns clockwise on screen. */
  readonly direction: number;
  readonly directionCount: number;
  /** The name of the direction: `S` for one, `S W N E` for four, `S SW W NW N NE E SE` for eight, `D<index>` otherwise. */
  readonly directionName: string;
  /**
   * Runs the lock's outline pass on the cell (D-10, PX-06): the finishing pass, called last, once the parts are drawn. It reads
   * `outline`, and for a selective outline the light and the ramps, so the sheet's read-set lists them. It draws nothing for `none`,
   * and it is an Error for an asset that declared `outline: false`.
   */
  outline(): void;
  /** The tokens of a ramp of the lock, dark to light; an Error with the ramp names when there is none. Reads every ramp. */
  ramp(name: string): readonly T[];
  /**
   * Shades the pixels of `region` that are not clear from their normal against the lock's light (D-11), with the steps of `ramp`
   * (token names, dark to light, for example `ctx.ramp('amber')`). `light` defaults to the lock's. See `shadeByNormal`.
   */
  shade(region: ShadeRegion, normal: NormalAt, ramp: readonly T[], light?: LightSource): void;
  /**
   * Paints `region` (a rectangle `{ x, y, w, h }` or a mask buffer) with `tokenA` and `tokenB` in an ordered pattern (D-13): `level` is a
   * whole number from 0 (all `tokenA`) to 16 (all `tokenB`). The tokens must be neighbouring steps of one ramp of the lock, so the
   * pattern is a soft step and not a jump. Reads every ramp. See `dither`.
   */
  dither(region: DitherRegion, tokenA: T, tokenB: T, level: number): void;
  /** The facing in radians, as `Frame3.facing` takes it: row 0 is π/2. */
  readonly facing: number;
  /** A seeded random generator: the same seed gives the same numbers, so the same source draws the same pixels. */
  rng(seed: number | string): Rng;
}

/** What `definePixelAsset` takes. */
export interface PixelAssetInput<L extends StyleSource> {
  /** The project's style lock: the JSON imported from `style.lock.json`. */
  lock: L;
  /** The asset's identifier; defaults to the sheet's name. */
  id?: string;
  /** A name for the exported sheet; defaults to the file name. */
  name?: string;
  /** The width of one cell in pixels, a whole number from 1. */
  width: number;
  /** The height of one cell in pixels, a whole number from 1. */
  height: number;
  /** How many frames across, a whole number from 1; default 1. Left out when the asset has `states` or `clips`: the strip is then made of them. */
  frames?: number;
  /** The playback speed recommended in frames per second; default 5. An asset with one clip that has its own `fps` takes the clip's. */
  fps?: number;
  /** Named animations over the frames, written to the atlas as `meta.animations`. */
  animations?: Record<string, number[]>;
  /**
   * Still states, drawn one cell each, first in the strip: `{ closed: (ctx) => ..., open: (ctx) => ... }`. A transition clip joins two of them.
   * The names are written to `meta.data.states` and each is a one-cell entry of `meta.animations`.
   */
  states?: Record<string, (context: PixelContext<TokenName<L>>) => void>;
  /**
   * Clips, after the states in the strip, each drawn by `render` with `ctx.clip` saying which frame it is: loops, holds, whole-pixel offsets, events and
   * transitions (see `PixelClipInput`). Written to `meta.animations` (a hold is a repeated index) and to `meta.data`, which then holds `clips`, `states` and
   * `offsets`: an engine role's strict data has no field for the offsets, so `data.role` is left out of such an asset.
   */
  clips?: Record<string, PixelClipInput>;
  /** How many facings go down the sheet as rows (1, 4 or 8 have named directions); default 1. */
  directions?: number;
  /**
   * `false` switches the outline pass off for this asset, which then draws its outline by hand (D-10). The lock allows it only through
   * an override recorded in `style.lock.json` with a reason (D-06): `{ "target": "<asset id>", "field": "outline", "value": false, "reason": "..." }`.
   * Without one the export of the sheet fails.
   */
  outline?: false;
  /** The anchor of every cell in whole pixels from its top left corner, usually where the object meets the ground. */
  pivot: { x: number; y: number };
  /** Extra data for the game, written to the atlas as `meta.data`. */
  data?: Record<string, unknown>;
  /** Draws one cell. Left out only by an asset whose cells are all still states. */
  render?(context: PixelContext<TokenName<L>>): void;
}

/** A pixel asset as `definePixelAsset` returns it and the pixel backend reads it. */
export interface PixelAsset {
  /** Tells a pixel asset from the asset of another backend. */
  readonly kind: 'pixel';
  readonly id?: string;
  readonly name?: string;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly fps?: number;
  readonly animations?: Record<string, number[]>;
  readonly directions: number;
  readonly pivot: { x: number; y: number };
  readonly data?: Record<string, unknown>;
  /** Whether the asset declared `outline: false`: the backend then needs an override of the lock for it (D-06, D-10). */
  readonly outlineOff: boolean;
  /** The palette of the lock the asset was defined with. Reading its lists reads the whole palette. */
  readonly palette: Palette;
  /** The paths of the style lock that every cell drawn so far read (LOCK-03), sorted: `palette.tokens.<name>`, `pixel.size`, `outline`, `light`, `facings`, or `palette.tokens` for the whole palette. */
  reads(): string[];
  /** Draws one cell of one direction into a new buffer of the cell's size: `frame` is the column of the strip (a still state or a frame of a clip when the asset has them). */
  renderCell(frame: number, direction: number): IndexedBuffer;
}

/** The names of the directions the exporter gives a row: one, four and eight have names, the rest are `D<index>`. */
const DIRECTION_NAMES: Record<number, readonly string[]> = {
  1: ['S'],
  4: ['S', 'W', 'N', 'E'],
  8: ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'],
};

/** Whether a value is a pixel asset (what a sheet's default export has to be for the pixel backend). */
export function isPixelAsset(value: unknown): value is PixelAsset {
  return typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'pixel' && typeof (value as { renderCell?: unknown }).renderCell === 'function';
}

function whole(field: string, value: unknown, min: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) throw new Error(`pixel: definePixelAsset: ${field} must be a whole number of ${min} or more, got ${String(value)}`);
  return value;
}

/** Declares a pixel asset: its cell, frames, directions, pivot and the `render` that draws a cell from the lock's tokens. */
export function definePixelAsset<const L extends StyleSource>(input: PixelAssetInput<L>): PixelAsset {
  const width = whole('width', input.width, 1);
  const height = whole('height', input.height, 1);
  const directions = whole('directions', input.directions ?? 1, 1);
  if (!input.pivot || typeof input.pivot !== 'object') throw new Error('pixel: definePixelAsset: pivot is required, for example pivot: { x: 8, y: 15 } (the pixel where the object meets the ground)');
  const pivot = { x: whole('pivot.x', input.pivot.x, 0), y: whole('pivot.y', input.pivot.y, 0) };
  if (input.fps !== undefined && !(typeof input.fps === 'number' && input.fps > 0)) throw new Error(`pixel: definePixelAsset: fps must be a number above 0, got ${String(input.fps)}`);
  const stateDrawings = input.states ?? {};
  const stateNames = Object.keys(stateDrawings);
  const clips = input.clips ?? {};
  const animated = stateNames.length > 0 || Object.keys(clips).length > 0;
  if (animated && input.frames !== undefined) throw new Error('pixel: definePixelAsset: frames is left out when the asset has states or clips: its strip is the states first, then the frames of each clip');
  for (const name of stateNames) if (typeof stateDrawings[name] !== 'function') throw new Error(`pixel: definePixelAsset: state "${name}" is a function that draws the still: (ctx) => { ... }`);
  if (typeof input.render !== 'function' && !(Object.keys(clips).length === 0 && stateNames.length > 0)) throw new Error('pixel: definePixelAsset: render(context) is required: the function that draws one cell (it may be left out only when the asset has states and no clips)');
  // The strip: for a plain asset `frames` cells across; for one with states or clips the states and then each clip's frames, and what the atlas says of them.
  const layout = animated ? layoutClips(clips, stateNames) : undefined;
  const frames = layout ? layout.cells.length : whole('frames', input.frames ?? 1, 1);
  if (layout && input.animations) for (const name of Object.keys(input.animations)) if (Object.hasOwn(layout.animations, name)) throw new Error(`pixel: definePixelAsset: animations and the states or clips both name "${name}": a name is written once`);
  const derived = layout ? clipData(clips, stateNames) : undefined;
  if (derived && input.data) for (const key of Object.keys(derived)) if (Object.hasOwn(input.data, key)) throw new Error(`pixel: definePixelAsset: data.${key} is written from the states and clips: take it out of data`);
  const animations = layout ? { ...input.animations, ...layout.animations } : input.animations;
  // A player reads one speed for the sheet (`meta.fps`): an asset with one clip and no `fps` of its own plays at the clip's, so the two never disagree.
  const clipNames = Object.keys(clips);
  const fps = input.fps ?? (clipNames.length === 1 ? clips[clipNames[0]].fps : undefined);
  const data = derived ? { ...input.data, ...derived } : input.data;
  const read = new Set<string>();
  const record: ReadRecorder = (path) => void read.add(path);
  const palette = paletteOf(input.lock, record);
  const style: PixelStyle = {
    get size() {
      record('pixel.size');
      return input.lock.pixel?.size;
    },
    get outline() {
      record('outline');
      return input.lock.outline;
    },
    get light() {
      record('light');
      return input.lock.light;
    },
    get facings() {
      record('facings');
      return input.lock.facings;
    },
    get ramps() {
      record('palette.ramps');
      return input.lock.palette.ramps ?? {};
    },
  };
  if (input.outline !== undefined && input.outline !== false) throw new Error(`pixel: definePixelAsset: outline is false (the pass is off, with an override in the lock) or left out, got ${String(input.outline)}`);
  const outlineOff = input.outline === false;
  const names = DIRECTION_NAMES[directions];

  return {
    kind: 'pixel',
    ...(input.id !== undefined ? { id: input.id } : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    width,
    height,
    frames,
    ...(fps !== undefined ? { fps } : {}),
    ...(animations ? { animations } : {}),
    directions,
    pivot,
    ...(data ? { data } : {}),
    outlineOff,
    palette,
    reads: () => [...read].sort(),
    renderCell(frame, direction) {
      if (!Number.isInteger(frame) || frame < 0 || frame >= frames) throw new Error(`pixel: frame ${frame} is outside the asset's ${frames} frame(s)`);
      if (!Number.isInteger(direction) || direction < 0 || direction >= directions) throw new Error(`pixel: direction ${direction} is outside the asset's ${directions} direction(s)`);
      const buffer = new IndexedBuffer(width, height);
      const plan = layout?.cells[frame];
      const clip = plan?.kind === 'clip' ? { name: plan.name, frame: plan.frame, frames: clips[plan.name].frames, t: plan.frame / clips[plan.name].frames } : undefined;
      const context: PixelContext<TokenName<L>> = {
        ...createDrawing<TokenName<L>>(buffer, palette),
        buffer,
        palette,
        style,
        width,
        height,
        frame: clip ? clip.frame : plan ? 0 : frame,
        frameCount: clip ? clip.frames : plan ? 1 : frames,
        t: clip ? clip.t : plan ? 0 : frame / frames,
        clip,
        state: plan?.kind === 'state' ? plan.name : undefined,
        drawState(name) {
          if (!Object.hasOwn(stateDrawings, name)) throw new Error(`pixel: drawState: no still state "${name}": the states are ${stateNames.map((state) => `"${state}"`).join(', ') || '(none)'}`);
          stateDrawings[name](context);
        },
        direction,
        directionCount: directions,
        directionName: names?.[direction] ?? `D${direction}`,
        facing: Math.PI / 2 + (direction * 2 * Math.PI) / directions,
        rng: (seed) => createRng(seed),
        outline() {
          if (outlineOff) throw new Error('pixel: outline() was called by an asset that declared outline: false: draw its outline by hand, or take outline: false out');
          const rule = ruleOf(palette, style);
          outline(buffer, rule, rule.mode === 'selective' ? style.light : undefined);
        },
        ramp: (name) => rampOf(style.ramps, name),
        dither: (region, tokenA, tokenB, level) => dither(buffer, palette, style.ramps, region, tokenA, tokenB, level),
        shade(region, normal, ramp, light) {
          shadeByNormal(buffer, region, normal, ramp.map((token) => palette.index(token)), light ?? style.light);
        },
      };
      if (plan?.kind === 'state') stateDrawings[plan.name](context);
      else input.render!(context);
      const offset = clip ? clips[clip.name].offsets?.[clip.frame] : undefined;
      return offset && (offset.x !== 0 || offset.y !== 0) ? shifted(buffer, offset, `${clip!.name} frame ${clip!.frame}`) : buffer;
    },
  };
}

/** A cell moved by its declared offset. An offset that pushes a pixel out of the cell is an Error: the shift would cut the drawing. */
function shifted(buffer: IndexedBuffer, offset: { x: number; y: number }, where: string): IndexedBuffer {
  const moved = translate(buffer, offset.x, offset.y);
  const count = (b: IndexedBuffer) => b.data.reduce((n, v) => n + (v === 0 ? 0 : 1), 0);
  if (count(moved) !== count(buffer)) throw new Error(`pixel: the offset ${offset.x}, ${offset.y} of ${where} moves a drawn pixel out of the cell: draw the clip with room around it, or make the cell larger`);
  return moved;
}

/** The lock's ramp `name`, or an Error that lists the ramps there are. */
function rampOf<T extends string>(ramps: Record<string, readonly string[]>, name: string): readonly T[] {
  if (!Object.hasOwn(ramps, name)) throw new Error(`pixel: the style lock has no ramp "${name}": its ramps are ${Object.keys(ramps).map((ramp) => `"${ramp}"`).join(', ') || '(none)'}`);
  return ramps[name] as readonly T[];
}

/** The lock's outline rule as palette indices (reading `outline`, and for a selective one the ramps, through the recorded accessors). */
function ruleOf(palette: Palette, style: PixelStyle): OutlineRule {
  const lock = style.outline;
  const mode = lock?.mode;
  if (mode !== 'none' && mode !== 'single' && mode !== 'selective') throw new Error(`pixel: the style lock's outline.mode is none, single or selective, got ${String(mode)}`);
  const color = lock?.token !== undefined ? palette.index(lock.token) : undefined;
  return {
    mode,
    ...(color !== undefined ? { color } : {}),
    ...(mode === 'selective' ? { ramps: Object.values(style.ramps).map((ramp) => ramp.map((token) => palette.index(token))) } : {}),
  };
}
