/**
 * Autotile tables (PIX-01, D-12, D-15): which tile a cell takes from the neighbours around it, as whole-number masks and nothing
 * else. A tile set is square, non-rotatable tiles; a tile is looked up by the mask of the cells around it and never turned or flipped
 * to fit (a rotated tile has its light, its outline and its texture turned with it).
 *
 * The blob mask has one bit for each of the eight neighbours. The bit order below is Diorama's own, clockwise from north, so a
 * player reads a mask with the same names as the `maskBits` of the atlas; the table of tiles a blob set needs is the one Boris the
 * Brave describes (the "blob" of his Tileset Roundup): a corner neighbour only matters when both edge neighbours beside it are set,
 * so the 256 masks reduce to 47 tiles, the isolated tile (mask 0) among them. His page numbers the neighbours in another order;
 * `tests/engine/autotile.test.ts` remaps his table into this order and checks it equals `BLOB_MASKS`.
 *
 * Each quarter of a blob tile has one of five looks, by the three neighbours beside it, so a set is drawn as 4 quarters in 5 looks
 * (20 small drawings) and the 47 tiles are assembled from them. A Wang set is the 16 combinations of four edge bits.
 */

import { IndexedBuffer } from './buffer.js';

/** The bits of a blob mask, clockwise from north. The atlas writes them as `maskBits`. */
export const BLOB_BITS = { N: 1, NE: 2, E: 4, SE: 8, S: 16, SW: 32, W: 64, NW: 128 } as const;

/** The bits of an edge mask, the ones `masksOf('edges')` and the scenery walls use: north, east, south, west. */
export const EDGE_BITS = { N: 1, E: 2, S: 4, W: 8 } as const;

/** The mask a blob tile is looked up by: whole number from 0 to 255. */
function checkedMask(call: string, mask: number, max: number): number {
  if (!Number.isInteger(mask) || mask < 0 || mask > max) throw new Error(`pixel: ${call}: a mask is a whole number from 0 to ${max}, got ${String(mask)}`);
  return mask;
}

/**
 * The blob mask with every corner bit that does not matter cleared: a corner neighbour counts only when both edge neighbours beside
 * it are set (a diagonal neighbour changes nothing about a tile that is open to neither of its sides). Every one of the 256 masks
 * reduces to one of 47.
 */
export function reduceBlob(mask: number): number {
  checkedMask('reduceBlob', mask, 255);
  let reduced = mask;
  if (!((mask & BLOB_BITS.N) && (mask & BLOB_BITS.E))) reduced &= ~BLOB_BITS.NE;
  if (!((mask & BLOB_BITS.S) && (mask & BLOB_BITS.E))) reduced &= ~BLOB_BITS.SE;
  if (!((mask & BLOB_BITS.S) && (mask & BLOB_BITS.W))) reduced &= ~BLOB_BITS.SW;
  if (!((mask & BLOB_BITS.N) && (mask & BLOB_BITS.W))) reduced &= ~BLOB_BITS.NW;
  return reduced;
}

/** The 47 distinct reduced masks, in ascending order: the tiles of a blob set, frame `i` being `BLOB_MASKS[i]`. */
export const BLOB_MASKS: readonly number[] = Object.freeze([...new Set(Array.from({ length: 256 }, (_, mask) => reduceBlob(mask)))].sort((a, b) => a - b));

/** The 16 edge masks of a Wang set in the order `masksOf('edges')` of the scenery uses: 0 to 15. */
export function wangMasks(): number[] {
  return Array.from({ length: 16 }, (_, mask) => mask);
}

/** The four quarters of a tile. */
export type Quadrant = 'nw' | 'ne' | 'se' | 'sw';

/** The quarters in the order a tile is composed. */
export const QUADRANTS: readonly Quadrant[] = ['nw', 'ne', 'se', 'sw'];

/**
 * The five looks of a quarter, by the two edge neighbours beside it (the horizontal one, west or east, and the vertical one, north or
 * south) and the corner neighbour between them:
 * - `inner`: both edge neighbours and the corner are set, the quarter is solid;
 * - `notch`: both edge neighbours are set and the corner is not, the quarter has the small bite of an inner corner;
 * - `edgeA`: only the horizontal neighbour is set, so the quarter's edge runs along its top or bottom (a horizontal divide);
 * - `edgeB`: only the vertical neighbour is set, so the quarter's edge runs along its left or right (a vertical divide);
 * - `outer`: neither edge neighbour is set, the quarter is the rounded outer corner.
 */
export type QuadrantState = 'inner' | 'edgeA' | 'edgeB' | 'outer' | 'notch';

/** The looks in the order a set lists them. */
export const QUADRANT_STATES: readonly QuadrantState[] = ['inner', 'edgeA', 'edgeB', 'outer', 'notch'];

/** The bits beside a quarter: its horizontal edge neighbour, its vertical one and the corner between them. */
const BESIDE: Record<Quadrant, { horizontal: number; vertical: number; corner: number }> = {
  nw: { horizontal: BLOB_BITS.W, vertical: BLOB_BITS.N, corner: BLOB_BITS.NW },
  ne: { horizontal: BLOB_BITS.E, vertical: BLOB_BITS.N, corner: BLOB_BITS.NE },
  se: { horizontal: BLOB_BITS.E, vertical: BLOB_BITS.S, corner: BLOB_BITS.SE },
  sw: { horizontal: BLOB_BITS.W, vertical: BLOB_BITS.S, corner: BLOB_BITS.SW },
};

/** The look of one quarter of the tile for a blob mask (reduced or not: a corner that does not count is not read). */
export function quadrantState(mask: number, quadrant: Quadrant): QuadrantState {
  checkedMask('quadrantState', mask, 255);
  const beside = BESIDE[quadrant];
  if (!beside) throw new Error(`pixel: quadrantState: a quadrant is nw, ne, se or sw, got ${String(quadrant)}`);
  const horizontal = (mask & beside.horizontal) !== 0;
  const vertical = (mask & beside.vertical) !== 0;
  if (horizontal && vertical) return mask & beside.corner ? 'inner' : 'notch';
  if (horizontal) return 'edgeA';
  if (vertical) return 'edgeB';
  return 'outer';
}

/** The twenty drawings of a blob set, each a square buffer of half the tile: one for each quarter in each look. */
export type QuadrantBuffers = Readonly<Record<Quadrant, Readonly<Record<QuadrantState, IndexedBuffer>>>>;

/**
 * Assembles the 47 blob tiles from the twenty quarters: each tile copies, for each of its four quarters, the drawing of the look its
 * mask selects (never rotated, never flipped: a quarter is a drawing of its own place). `size` is the tile's side and must be even,
 * so the four quarters meet at the middle; every buffer is `size / 2` square. The tiles are keyed by reduced mask.
 */
export function composeBlob(size: number, quadrants: QuadrantBuffers): Map<number, IndexedBuffer> {
  if (!Number.isInteger(size) || size < 2) throw new Error(`pixel: composeBlob: size must be a whole number of 2 or more, got ${String(size)}`);
  if (size % 2 !== 0) throw new Error(`pixel: composeBlob: size ${size} is odd, so the four quarters could not meet at the middle: use an even size, such as ${size - 1} or ${size + 1}`);
  const half = size / 2;
  for (const quadrant of QUADRANTS) {
    for (const state of QUADRANT_STATES) {
      const buffer = quadrants[quadrant]?.[state];
      if (!buffer) throw new Error(`pixel: composeBlob: the ${quadrant} quarter has no drawing for its ${state} look: a blob set is 4 quarters in 5 looks, 20 drawings`);
      if (buffer.width !== half || buffer.height !== half) throw new Error(`pixel: composeBlob: the ${quadrant} ${state} quarter is ${buffer.width}x${buffer.height}, and a quarter of a ${size} px tile is ${half}x${half}`);
    }
  }
  const origin: Record<Quadrant, [number, number]> = { nw: [0, 0], ne: [half, 0], se: [half, half], sw: [0, half] };
  const tiles = new Map<number, IndexedBuffer>();
  for (const mask of BLOB_MASKS) {
    const tile = new IndexedBuffer(size, size);
    for (const quadrant of QUADRANTS) {
      const source = quadrants[quadrant][quadrantState(mask, quadrant)];
      const [ox, oy] = origin[quadrant];
      for (let y = 0; y < half; y++) tile.data.set(source.data.subarray(y * half, (y + 1) * half), (oy + y) * size + ox);
    }
    tiles.set(mask, tile);
  }
  return tiles;
}
