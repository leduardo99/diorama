/**
 * PX-01, palette closure (CHK-02, D-22): every opaque pixel of a pixel sheet is exactly a color of the project's palette (the tokens of
 * the style lock). Exact: a color one step off is off the palette. It raises one finding per cell that holds any pixel off the palette,
 * at the first such pixel in reading order, with the count of those pixels as the measured value and the nearest token in the hint.
 * Clear pixels have no color and partly transparent ones are PX-03's, so only alpha 255 is judged; for an indexed sheet the entry the
 * clear slot uses is never read, because no pixel with alpha 0 is. The exporter draws from the palette only, so this guards images made
 * elsewhere (`check --image`) and sheets exported with an older palette.
 */

import { hexToOklab, oklabDistance, parseColor, type Oklab } from '@diorama/core/color';
import type { Check, CheckInput, Finding } from '@diorama/core/checks';

/** A token of the lock's palette: its name, its color as one number and as OKLab (for the nearest one). */
interface Token {
  name: string;
  key: number;
  hex: string;
  lab: Oklab;
}

const rgbKey = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b;
const hexOf = (key: number): string => `#${key.toString(16).padStart(6, '0')}`;

/** The tokens of a lock in the order it declares them, or null when the lock has no palette to hold a sheet to (the backend and the layout rules say why). */
function tokensOf(lock: unknown): Token[] | null {
  if (lock === null || typeof lock !== 'object') return null;
  const palette = (lock as { palette?: unknown }).palette;
  const tokens = palette !== null && typeof palette === 'object' ? (palette as { tokens?: unknown }).tokens : null;
  if (tokens === null || typeof tokens !== 'object') return null;
  const out: Token[] = [];
  for (const [name, hex] of Object.entries(tokens as Record<string, unknown>)) {
    if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) continue;
    const { r, g, b } = parseColor(hex);
    out.push({ name, key: rgbKey(r, g, b), hex: hex.toLowerCase(), lab: hexToOklab(hex) });
  }
  return out.length > 0 ? out : null;
}

/** The token closest to a color in OKLab; the first of the lock wins a tie. */
function nearest(tokens: Token[], key: number): Token {
  const lab = hexToOklab(hexOf(key));
  let best = tokens[0];
  let bestDistance = oklabDistance(lab, best.lab);
  for (const token of tokens) {
    const distance = oklabDistance(lab, token.lab);
    if (distance < bestDistance) {
      best = token;
      bestDistance = distance;
    }
  }
  return best;
}

/** The finding of one cell, or null when every opaque pixel of it is a token. */
function offPalette(input: CheckInput, cell: CheckInput['cells'][number], tokens: Token[], known: Set<number>): Finding | null {
  let count = 0;
  let first: { x: number; y: number; key: number } | null = null;
  // An atlas that places a cell past the image has nothing to read there: only the part inside the image is judged.
  const height = Math.min(cell.height, input.height - cell.y);
  const width = Math.min(cell.width, input.width - cell.x);
  for (let y = 0; y < height; y++) {
    const row = (cell.y + y) * input.width + cell.x;
    for (let x = 0; x < width; x++) {
      const at = (row + x) * 4;
      if (input.pixels[at + 3] !== 255) continue;
      const key = rgbKey(input.pixels[at], input.pixels[at + 1], input.pixels[at + 2]);
      if (known.has(key)) continue;
      count++;
      if (first === null) first = { x, y, key };
    }
  }
  if (first === null) return null;
  const close = nearest(tokens, first.key);
  return {
    rule: 'PX-01',
    tier: 'A1',
    sheet: input.sheet,
    cell: cell.index,
    frame: cell.frame,
    x: Math.floor(first.x / input.scale),
    y: Math.floor(first.y / input.scale),
    measured: count,
    threshold: 0,
    hint: `${count} opaque pixel${count === 1 ? '' : 's'} of this cell ${count === 1 ? 'is' : 'are'} not a color of the palette (the first is ${hexOf(first.key)}, nearest token "${close.name}" ${close.hex}): redraw with a token of the palette, or add the color to the palette of style.lock.json; to accept it, add an override { "target": "${input.sheet}", "field": "rule:PX-01", "reason": "..." }`,
  };
}

/** PX-01: every opaque pixel of a pixel sheet is a color of the lock's palette. */
export const paletteClosure: Check = {
  id: 'palette-closure',
  rules: ['PX-01'],
  tier: 'A1',
  scope: 'sheet',
  run(input) {
    const tokens = tokensOf(input.lock);
    if (tokens === null || input.pixels.length < input.width * input.height * 4) return [];
    const known = new Set(tokens.map(token => token.key));
    const findings: Finding[] = [];
    for (const cell of input.cells) {
      const found = offPalette(input, cell, tokens, known);
      if (found) findings.push(found);
    }
    return findings;
  },
};
