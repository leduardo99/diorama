/**
 * PX-03, binary alpha (CHK-02, D-22): every pixel of a pixel sheet is fully clear (alpha 0) or fully opaque (alpha 255). Exact: it reads
 * the alpha of every pixel of each cell and raises one finding per cell that holds any other value, at the first such pixel in reading
 * order, with that alpha as the measured value. The sheets the exporter writes cannot break it (an indexed PNG's only clear slot is
 * entry 0), so it guards images made elsewhere, which `npm run check -- <project> --image <png>` reads.
 */

import type { Check, CheckInput, Finding } from '@diorama/core/checks';

/** The finding of one cell, or null when every pixel of it is clear or opaque. */
function softAlpha(input: CheckInput, cell: CheckInput['cells'][number]): Finding | null {
  let count = 0;
  let first: { x: number; y: number; alpha: number } | null = null;
  // An atlas that places a cell past the image has nothing to read there: only the part inside the image is judged.
  const height = Math.min(cell.height, input.height - cell.y);
  const width = Math.min(cell.width, input.width - cell.x);
  for (let y = 0; y < height; y++) {
    const row = (cell.y + y) * input.width + cell.x;
    for (let x = 0; x < width; x++) {
      const alpha = input.pixels[(row + x) * 4 + 3];
      if (alpha === 0 || alpha === 255) continue;
      count++;
      if (first === null) first = { x, y, alpha };
    }
  }
  if (first === null) return null;
  return {
    rule: 'PX-03',
    tier: 'A1',
    sheet: input.sheet,
    cell: cell.index,
    frame: cell.frame,
    x: Math.floor(first.x / input.scale),
    y: Math.floor(first.y / input.scale),
    measured: first.alpha,
    threshold: '0 or 255',
    hint: `${count} pixel${count === 1 ? '' : 's'} of this cell ${count === 1 ? 'is' : 'are'} partly transparent (the first has alpha ${first.alpha}): make each fully opaque in a palette color or clear it, and soften edges with opaque pixels placed by hand; to accept it, add an override { "target": "${input.sheet}", "field": "rule:PX-03", "reason": "..." }`,
  };
}

/** PX-03: no pixel of a pixel sheet is partly transparent. A sheet whose pixel bytes are not RGBA has no alpha to read. */
export const binaryAlpha: Check = {
  id: 'binary-alpha',
  rules: ['PX-03'],
  tier: 'A1',
  scope: 'sheet',
  run(input) {
    if (input.pixels.length < input.width * input.height * 4) return [];
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const found = softAlpha(input, cell);
      if (found) findings.push(found);
    }
    return findings;
  },
};
