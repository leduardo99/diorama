/**
 * ASCII matrices (PIX-01, D-09 path 2): a pixel drawing written as rows of characters, with a legend that says which token each
 * character is. The idea is the legend of an ASCII sprite, nothing more: a matrix is checked strictly before it draws, so a ragged
 * row or a character the legend lacks is an Error that names the row and the character, and nothing is half drawn.
 *
 *     drawMatrix(['.##.', '#aa#', '.##.'], { '#': 'ink', a: 'amber.1' }, 4, 2);
 *
 * `.` is clear unless the legend gives it a token. A space is a character like any other: the legend names it or the matrix fails.
 */

import type { Palette } from './palette.js';

/** Throws unless the matrix is well formed, then draws it with `put(x, y, index)`; a clear pixel is never put. */
export function drawMatrixInto(
  rows: readonly string[],
  legend: Readonly<Record<string, string>>,
  ox: number,
  oy: number,
  palette: Palette,
  put: (x: number, y: number, index: number) => void,
): void {
  if (!Array.isArray(rows) || (rows as unknown[]).some((row) => typeof row !== 'string')) throw new Error('pixel: drawMatrix: rows is a list of strings, one string for each row of pixels');
  if (typeof legend !== 'object' || legend === null) throw new Error('pixel: drawMatrix: legend is an object that maps each character to a token, such as { "#": "ink" }');
  for (const key of Object.keys(legend)) {
    if (Array.from(key).length !== 1) throw new Error(`pixel: drawMatrix: the legend key "${key}" is not one character: each key stands for one pixel`);
  }
  const cells: string[][] = rows.map((row) => Array.from(row));
  const width = cells[0]?.length ?? 0;
  cells.forEach((row, r) => {
    if (row.length !== width) throw new Error(`pixel: drawMatrix: row ${r + 1} has ${row.length} characters and row 1 has ${width}: every row of a matrix has the same length`);
  });
  const used = new Map<string, number>();
  cells.forEach((row, r) =>
    row.forEach((char, c) => {
      if (used.has(char)) return;
      if (Object.hasOwn(legend, char)) {
        used.set(char, palette.index(legend[char]));
      } else if (char === '.') {
        used.set(char, 0);
      } else {
        throw new Error(`pixel: drawMatrix: row ${r + 1}, column ${c + 1}: the character "${char}" is not in the legend: add it, for example { "${char}": "<token>" }`);
      }
    }),
  );
  cells.forEach((row, r) =>
    row.forEach((char, c) => {
      const index = used.get(char)!;
      if (index !== 0) put(ox + c, oy + r, index);
    }),
  );
}
