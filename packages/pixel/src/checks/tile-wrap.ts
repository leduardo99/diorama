/**
 * TL-01, a tile that repeats must wrap (CHK-02): for a sheet whose atlas says `tileable: true`, each cell is a pattern that meets itself on
 * every side, so the last column sits beside the first and the last row beside the first when it repeats. At every row, the pixel at the left
 * edge and the pixel at the right edge must both be drawn or both be clear (and the same for every column, top and bottom): where one is drawn
 * and the other is not, a shape ends at the cell's edge in a straight cut, which shows as a seam every time the tile repeats. It judges
 * opacity only; whether the colors on the two sides suit each other is a matter of the art and not of a measure. It raises one finding per
 * cell, at the first disagreement in reading order (rows first, then columns), with the count of disagreeing rows and columns.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';
import { gridOf, opaqueAt, type CellGrid } from './grid.js';
import { THRESHOLDS } from './thresholds.js';
import { isTileable } from './tiles.js';

/** The rows where the two side columns disagree on opacity, then the columns where the top and bottom rows do, as the pixel to point at on the first side. */
export function seamsOf(grid: CellGrid): { rows: number[]; columns: number[] } {
  const rows: number[] = [];
  const columns: number[] = [];
  if (grid.width < 1 || grid.height < 1) return { rows, columns };
  for (let y = 0; y < grid.height; y++) if (opaqueAt(grid, 0, y) !== opaqueAt(grid, grid.width - 1, y)) rows.push(y);
  for (let x = 0; x < grid.width; x++) if (opaqueAt(grid, x, 0) !== opaqueAt(grid, x, grid.height - 1)) columns.push(x);
  return { rows, columns };
}

/** TL-01: no cell of a tileable sheet has a seam. */
export const tileWrap: Check = {
  id: 'tile-wrap',
  rules: ['TL-01'],
  tier: 'A1',
  scope: 'sheet',
  run(input: CheckInput) {
    if (!isTileable(input.atlas)) return [];
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const { rows, columns } = seamsOf(gridOf(input, cell));
      const count = rows.length + columns.length;
      if (count <= THRESHOLDS['TL-01']) continue;
      const first = rows.length > 0 ? { x: 0, y: rows[0], where: `row ${rows[0]}: the pixel at the left edge and the pixel at the right edge of that row are not both drawn or both clear` } : { x: columns[0], y: 0, where: `column ${columns[0]}: the pixel at the top edge and the pixel at the bottom edge of that column are not both drawn or both clear` };
      findings.push({
        rule: 'TL-01',
        tier: 'A1',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x: first.x,
        y: first.y,
        measured: count,
        threshold: THRESHOLDS['TL-01'],
        hint: `this tile repeats, and ${count} of its edge rows and columns have a seam (${rows.length} row${rows.length === 1 ? '' : 's'}, ${columns.length} column${columns.length === 1 ? '' : 's'}), the first at ${first.where}: carry what leaves one edge around to the other edge, or take tileable: true out of the sheet's data if it is not meant to repeat; to accept it, add an override { "target": "${input.sheet}", "field": "rule:TL-01", "reason": "..." }`,
      });
    }
    return findings;
  },
};
