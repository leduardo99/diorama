/**
 * TL-03, a tile set must answer every neighbour mask (CHK-02): a sheet whose atlas says `connect: 'blob'` or `connect: 'edges'` is a tile set
 * that a game reads by the mask of the cells around a cell. A game does not reduce a mask or guess a tile, so the table in the atlas (`tiles`)
 * has to hold an answer for every mask it can be asked: all 256 masks for a blob set, each pointing at the frame of its reduced mask (the
 * same table the composer writes), and all 16 for an edges set. The required masks come from `BLOB_MASKS`, `reduceBlob` and `wangMasks`,
 * the tables the tile set is made from. It raises one finding for the sheet, at its first cell, with the masks the table lacks or points at
 * the wrong tile in the hint and their count as the measured value.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { BLOB_MASKS, reduceBlob, wangMasks } from '../autotile.js';
import { THRESHOLDS } from './thresholds.js';
import { tileTableOf } from './tiles.js';

/** How many masks the hint names before it says how many more there are. */
const NAMED = 8;

const list = (masks: number[]): string => `${masks.slice(0, NAMED).join(', ')}${masks.length > NAMED ? `, and ${masks.length - NAMED} more` : ''}`;

/** The masks a table lacks, and (for a blob set) the masks it points at a tile that is not the tile of the reduced mask. */
export function coverageOf(connect: 'blob' | 'edges', frames: Map<number, number>): { missing: number[]; wrong: number[] } {
  const missing: number[] = [];
  const wrong: number[] = [];
  if (connect === 'edges') {
    for (const mask of wangMasks()) if (!frames.has(mask)) missing.push(mask);
    return { missing, wrong };
  }
  // A blob table answers all 256 raw masks. The 47 reduced masks are the tiles themselves; the rest must name the tile of their reduction.
  for (let mask = 0; mask < 256; mask++) {
    const frame = frames.get(mask);
    if (frame === undefined) missing.push(mask);
    else if (!BLOB_MASKS.includes(mask) && frames.has(reduceBlob(mask)) && frames.get(reduceBlob(mask)) !== frame) wrong.push(mask);
  }
  return { missing, wrong };
}

/** TL-03: the tile table of a blob or edges set answers every mask. */
export const tileCoverage: Check = {
  id: 'tile-coverage',
  rules: ['TL-03'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    const table = tileTableOf(input.atlas);
    if (table === null) return [];
    const { missing, wrong } = coverageOf(table.connect, table.frames);
    const count = missing.length + wrong.length;
    if (count <= THRESHOLDS['TL-03']) return [];
    const need = table.connect === 'blob' ? 'all 256 masks, 47 of them tiles of their own' : 'all 16 masks';
    const parts = [
      ...(missing.length > 0 ? [`no tile for mask${missing.length === 1 ? '' : 's'} ${list(missing)}`] : []),
      ...(wrong.length > 0 ? [`mask${wrong.length === 1 ? '' : 's'} ${list(wrong)} not pointing at the tile of ${wrong.length === 1 ? 'its' : 'their'} reduced mask`] : []),
    ];
    return [
      {
        rule: 'TL-03',
        tier: 'A1',
        sheet: input.sheet,
        cell: 0,
        frame: 0,
        x: 0,
        y: 0,
        measured: count,
        threshold: THRESHOLDS['TL-03'],
        hint: `${table.connect === 'blob' ? 'a blob' : 'an edges'} tile set answers ${need}, and this table has ${parts.join(' and ')}: draw the missing tiles through definePixelTileSet, which writes the whole table; to accept it, add an override { "target": "${input.sheet}", "field": "rule:TL-03", "reason": "..." }`,
      } satisfies Finding,
    ];
  },
};
