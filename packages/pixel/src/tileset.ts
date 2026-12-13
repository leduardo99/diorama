/**
 * A tile set that a game places by the neighbours around each cell (PIX-01, D-12, D-15): `definePixelTileSet` returns a pixel asset
 * whose frames are the tiles of one template and whose atlas carries the table that says which frame a neighbour mask takes.
 *
 * - `blob47`: a blob set (47 tiles). The agent draws the 4 quarters of a tile in 5 looks each (20 small drawings, `autotile.ts`) and the
 *   47 tiles are assembled from them, copied and never rotated. With `mirrorOk: true` the art is symmetric and only the north west
 *   quarter is drawn: the other three are its mirrors.
 * - `wang16`: the 16 combinations of four edges, one drawing for each, written to the atlas in the order `masksOf('edges')` uses.
 *
 * The atlas holds the contract it already has (`role: 'tile'`, `connect`, `maskBits`, `tiles`): a blob set lists all 256 raw masks, each
 * with the frame of its reduced mask, so a player looks a tile up by the mask of its neighbours with no reduction code of its own.
 */

import { IndexedBuffer } from './buffer.js';
import { BLOB_BITS, BLOB_MASKS, EDGE_BITS, QUADRANTS, QUADRANT_STATES, composeBlob, reduceBlob, wangMasks, type Quadrant, type QuadrantBuffers, type QuadrantState } from './autotile.js';
import { definePixelAsset, type PixelAsset, type PixelContext, type StyleSource, type TokenName } from './asset.js';
import { dither, type DitherRegion } from './dither.js';
import { createDrawing, type Drawing } from './primitives.js';
import { flipH, flipV } from './transform.js';

/** What a drawing of a quarter or of a tile is given: the drawing calls, its buffer and the lock's ramps. */
export interface TileContext<T extends string = string> extends Drawing<T> {
  readonly buffer: IndexedBuffer;
  readonly width: number;
  readonly height: number;
  /** The tokens of a ramp of the lock, dark to light. */
  ramp(name: string): readonly T[];
  /** A dither inside this drawing (see `dither`): coordinates are the drawing's own, so a quarter at a multiple of 4 keeps the pattern. */
  dither(region: DitherRegion, tokenA: T, tokenB: T, level: number): void;
}

/** One drawing of a quarter or a tile: an ASCII matrix (one string per row, `legend` says what each character is) or a function that draws. */
export type TileDrawing<T extends string = string> = readonly string[] | ((context: TileContext<T>) => void);

/** The five drawings of one quarter. */
export type QuarterDrawings<T extends string = string> = Readonly<Record<QuadrantState, TileDrawing<T>>>;

interface TileSetBase<L extends StyleSource> {
  /** The project's style lock. */
  lock: L;
  id?: string;
  name?: string;
  /** The side of a tile in pixels. A blob set needs an even side, so its four quarters meet at the middle. */
  size: number;
  /** What each character of an ASCII matrix is, as a token of the lock; needed when a drawing is a matrix. */
  legend?: Readonly<Record<string, TokenName<L>>>;
}

/** A blob set: 4 quarters in 5 looks, or the north west quarter alone with `mirrorOk`. */
export interface BlobTileSetInput<L extends StyleSource> extends TileSetBase<L> {
  template: 'blob47';
  /** The twenty drawings, by quarter and look. With `mirrorOk: true` only `nw` is read. */
  quadrants: Readonly<Partial<Record<Quadrant, QuarterDrawings<TokenName<L>>>>>;
  /** The art is symmetric: draw `nw` only, and the other quarters are its mirrors. Default false: all 20 are drawn. */
  mirrorOk?: boolean;
}

/** A Wang set of 16 tiles: one drawing for each combination of the four edges, keyed by its mask (north 1, east 2, south 4, west 8). */
export interface WangTileSetInput<L extends StyleSource> extends TileSetBase<L> {
  template: 'wang16';
  /** The sixteen tiles, keyed by edge mask 0 to 15. Each drawing is given the whole tile. */
  tiles: Readonly<Record<number, TileDrawing<TokenName<L>>>>;
}

export type TileSetInput<L extends StyleSource> = BlobTileSetInput<L> | WangTileSetInput<L>;

/** A function of a drawing or the matrix: draws it into the context, which has the buffer to draw into. */
function drawInto<T extends string>(drawing: TileDrawing<T>, context: TileContext<T>, legend: Readonly<Record<string, T>> | undefined, where: string): void {
  if (typeof drawing === 'function') {
    drawing(context);
    return;
  }
  if (!Array.isArray(drawing)) throw new Error(`pixel: definePixelTileSet: ${where} is a function that draws or an ASCII matrix (an array of strings), got ${typeof drawing}`);
  if (!legend) throw new Error(`pixel: definePixelTileSet: ${where} is an ASCII matrix and the set has no legend: add legend: { '#': 'some.token' } to definePixelTileSet`);
  context.drawMatrix(drawing, legend);
}

/** The context of a drawing over its own small buffer, with the lock's ramps and the pattern of its own coordinates. */
function contextOf<L extends StyleSource>(ctx: PixelContext<TokenName<L>>, buffer: IndexedBuffer): TileContext<TokenName<L>> {
  return {
    ...createDrawing<TokenName<L>>(buffer, ctx.palette),
    buffer,
    width: buffer.width,
    height: buffer.height,
    ramp: ctx.ramp,
    dither: (region, tokenA, tokenB, level) => dither(buffer, ctx.palette, ctx.style.ramps, region, tokenA, tokenB, level),
  };
}

function whole(field: string, value: unknown, min: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) throw new Error(`pixel: definePixelTileSet: ${field} must be a whole number of ${min} or more, got ${String(value)}`);
  return value;
}

/** Declares a tile set (see the file's header). */
export function definePixelTileSet<const L extends StyleSource>(input: TileSetInput<L>): PixelAsset {
  const template = (input as { template?: unknown }).template;
  if (template !== 'blob47' && template !== 'wang16') throw new Error(`pixel: definePixelTileSet: template is 'blob47' (47 tiles from 4 quarters in 5 looks) or 'wang16' (16 edge tiles), got ${String(template)}`);
  const size = whole('size', input.size, 2);
  const half = size / 2;
  const center = { x: Math.floor(size / 2), y: Math.floor(size / 2) };

  if (template === 'blob47') {
    const blob = input as BlobTileSetInput<L>;
    if (size % 2 !== 0) throw new Error(`pixel: definePixelTileSet: a blob set has an even size, so its four quarters meet at the middle; ${size} is odd: use ${size - 1} or ${size + 1}`);
    if (!blob.quadrants || typeof blob.quadrants !== 'object') throw new Error("pixel: definePixelTileSet: a 'blob47' set needs quadrants: { nw: { inner, edgeA, edgeB, outer, notch }, ne: ..., se: ..., sw: ... } (or only nw with mirrorOk: true)");
    const needed = blob.mirrorOk === true ? (['nw'] as const) : QUADRANTS;
    const missing: string[] = [];
    for (const quadrant of needed) for (const state of QUADRANT_STATES) if (blob.quadrants[quadrant]?.[state] === undefined) missing.push(`${quadrant}.${state}`);
    if (missing.length > 0) throw new Error(`pixel: definePixelTileSet: a blob set draws ${needed.length * 5} quarters (4 quarters in 5 looks, or nw alone with mirrorOk: true) and ${missing.length} ${missing.length === 1 ? 'is' : 'are'} missing: ${missing.join(', ')}`);
    const frames = BLOB_MASKS.length;
    const tiles = Array.from({ length: 256 }, (_, mask) => ({ frame: BLOB_MASKS.indexOf(reduceBlob(mask)), mask, variant: 0 }));
    // The quarters are drawn once, on the first tile that needs them, and copied for every other tile.
    let composed: Map<number, IndexedBuffer> | undefined;
    return definePixelAsset({
      lock: blob.lock,
      ...(blob.id !== undefined ? { id: blob.id } : {}),
      ...(blob.name !== undefined ? { name: blob.name } : {}),
      width: size,
      height: size,
      frames,
      pivot: center,
      data: { role: 'tile', connect: 'blob', maskBits: { ...BLOB_BITS }, tiles, variants: 1, layer: 0 },
      render(ctx) {
        if (!composed) {
          const buffers = {} as Record<Quadrant, Record<QuadrantState, IndexedBuffer>>;
          const draw = (source: Quadrant, state: QuadrantState): IndexedBuffer => {
            const buffer = new IndexedBuffer(half, half);
            drawInto(blob.quadrants[source]![state]!, contextOf<L>(ctx, buffer), blob.legend as Readonly<Record<string, TokenName<L>>> | undefined, `quadrants.${source}.${state}`);
            return buffer;
          };
          for (const quadrant of QUADRANTS) {
            buffers[quadrant] = {} as Record<QuadrantState, IndexedBuffer>;
            for (const state of QUADRANT_STATES) {
              if (blob.mirrorOk === true) {
                const base = draw('nw', state);
                buffers[quadrant][state] = quadrant === 'nw' ? base : quadrant === 'ne' ? flipH(base) : quadrant === 'sw' ? flipV(base) : flipV(flipH(base));
              } else {
                buffers[quadrant][state] = draw(quadrant, state);
              }
            }
          }
          composed = composeBlob(size, buffers as QuadrantBuffers);
        }
        ctx.stamp(composed.get(BLOB_MASKS[ctx.frame])!, 0, 0);
      },
    });
  }

  const wang = input as WangTileSetInput<L>;
  if (!wang.tiles || typeof wang.tiles !== 'object') throw new Error("pixel: definePixelTileSet: a 'wang16' set needs tiles: { 0: ..., 1: ..., ... 15: ... }, one drawing for each edge mask (north 1, east 2, south 4, west 8)");
  const masks = wangMasks();
  const stray = Object.keys(wang.tiles).filter((key) => !masks.includes(Number(key)) || String(Number(key)) !== key);
  if (stray.length > 0) throw new Error(`pixel: definePixelTileSet: a wang16 set has the masks 0 to 15 (north ${EDGE_BITS.N}, east ${EDGE_BITS.E}, south ${EDGE_BITS.S}, west ${EDGE_BITS.W}), and tiles has ${stray.map((key) => `"${key}"`).join(', ')}`);
  const missing = masks.filter((mask) => wang.tiles[mask] === undefined);
  if (missing.length > 0) throw new Error(`pixel: definePixelTileSet: a wang16 set draws all 16 tiles and ${missing.length} ${missing.length === 1 ? 'is' : 'are'} missing: mask${missing.length === 1 ? '' : 's'} ${missing.join(', ')}`);
  return definePixelAsset({
    lock: wang.lock,
    ...(wang.id !== undefined ? { id: wang.id } : {}),
    ...(wang.name !== undefined ? { name: wang.name } : {}),
    width: size,
    height: size,
    frames: masks.length,
    pivot: center,
    data: { role: 'tile', connect: 'edges', maskBits: { ...EDGE_BITS }, tiles: masks.map((mask, frame) => ({ frame, mask, variant: 0 })), variants: 1, layer: 0 },
    render(ctx) {
      const mask = masks[ctx.frame];
      drawInto(wang.tiles[mask], contextOf<L>(ctx, ctx.buffer), wang.legend as Readonly<Record<string, TokenName<L>>> | undefined, `tiles[${mask}]`);
    },
  });
}
