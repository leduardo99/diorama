/**
 * What the tile checks read of a sheet's atlas (TL-01, TL-03, TL-04): whether the sheet's art is declared to repeat, and the table a tile
 * set writes (`connect`, `maskBits`, `tiles`: which frame a neighbour mask takes). The atlas has been read through the schema already; it is
 * read here defensively all the same, because a check also judges an atlas that another tool wrote by hand.
 */

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The `meta.data` of an atlas, or null when there is none. */
export function dataOf(atlas: unknown): Record<string, unknown> | null {
  const meta = isRecord(atlas) ? atlas.meta : undefined;
  const data = isRecord(meta) ? meta.data : undefined;
  return isRecord(data) ? data : null;
}

/** Whether the sheet declares its tiles repeat (`data.tileable: true`): each cell is then a pattern that meets itself on every side. */
export function isTileable(atlas: unknown): boolean {
  return dataOf(atlas)?.tileable === true;
}

/** The two ways a tile set's neighbours are read: `blob` (eight neighbours, bits clockwise from north) and `edges` (four edges: N 1, E 2, S 4, W 8). */
export type Connect = 'blob' | 'edges';

/** The table of a tile set: how its neighbours are read, and for each mask the frame of its tile (the first listed when a mask has several variants). */
export interface TileTable {
  connect: Connect;
  /** The frame the table gives for each mask it lists. */
  frames: Map<number, number>;
}

/** The tile table of an atlas, or null when the sheet is not a blob or edges tile set (the checks have nothing to say about it). */
export function tileTableOf(atlas: unknown): TileTable | null {
  const data = dataOf(atlas);
  if (data === null) return null;
  const connect = data.connect === 'blob' || data.connect === 'edges' ? data.connect : null;
  if (connect === null) return null;
  const frames = new Map<number, { frame: number; variant: number }>();
  if (Array.isArray(data.tiles)) {
    for (const entry of data.tiles) {
      if (!isRecord(entry) || !Number.isInteger(entry.mask) || !Number.isInteger(entry.frame)) continue;
      const mask = entry.mask as number;
      const variant = Number.isInteger(entry.variant) ? (entry.variant as number) : 0;
      const known = frames.get(mask);
      if (known === undefined || variant < known.variant) frames.set(mask, { frame: entry.frame as number, variant });
    }
  }
  return { connect, frames: new Map([...frames].map(([mask, found]) => [mask, found.frame])) };
}
