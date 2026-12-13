/**
 * Writes the bad images of the exact pixel rules the engine cannot break (D-25): PNGs as an outside tool could make them, each
 * breaking one rule of the pixel direction and no other, to be judged by `npm run check -- tests/fixtures/pixel --image <png>`.
 *
 *   tsx scripts/make-bad-images.ts
 *
 * They are inputs, not exports: the exporter never writes a pixel that is not on the palette, partly transparent or off the grid, so
 * no sheet can show these rules failing. Every color is a token of the good fixture's lock (tests/fixtures/pixel/style.lock.json), read
 * through the lock schema, except the one the off-palette image exists to show. The PNGs are written with the repository's own writer
 * (apps/cli/png.ts) from fixed numbers: no clock and no randomness, so running the script again gives the same bytes, and
 * `git diff --exit-code tests/fixtures/pixel-bad-images` after a run proves the committed files are what it makes.
 * tests/fixtures/pixel-bad-expected.json lists the findings each image must raise.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseStyleLock } from '@diorama/schema';
import { parseColor } from '@diorama/core/color';
import { encodePng } from '../apps/cli/png.js';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'tests/fixtures/pixel-bad-images');
const LOCK = join(ROOT, 'tests/fixtures/pixel/style.lock.json');

/** The tokens of the good fixture's lock, as red, green and blue bytes. */
function tokens(): Record<string, [number, number, number]> {
  const parsed = parseStyleLock(readFileSync(LOCK, 'utf8'), 'tests/fixtures/pixel/style.lock.json');
  if (!parsed.ok) throw new Error(parsed.lines.join('\n'));
  const out: Record<string, [number, number, number]> = {};
  for (const [name, hex] of Object.entries(parsed.value.palette.tokens)) {
    const { r, g, b } = parseColor(hex);
    out[name] = [r, g, b];
  }
  return out;
}

const PALETTE = tokens();
const color = (name: string): [number, number, number] => {
  const found = PALETTE[name];
  if (!found) throw new Error(`the lock of tests/fixtures/pixel has no token "${name}"`);
  return found;
};

/** A 16 x 16 gem: an outline (`o`), a body (`r`), a shade (`d`) and a highlight (`h`) on a clear ground (`.`). Fixed, so every image starts the same. */
const GEM = [
  '................',
  '................',
  '.....oooooo.....',
  '...ooorrrrooo...',
  '..oorrrhhrrroo..',
  '..orrrhrrrrrro..',
  '.orrrrrrrrrrrro.',
  '.orrrrrrrrrrrdo.',
  '.orrrrrrrrrrddo.',
  '.orrrrrrrrdddro.',
  '..orrrrrdddddo..',
  '..oorrdddddroo..',
  '...ooodddooo....',
  '.....oooooo.....',
  '................',
  '................',
];

const LEGEND: Record<string, string> = { o: 'neutral.0', r: 'red.2', d: 'red.1', h: 'red.3' };

/** The gem as RGBA bytes, `scale` image pixels to an art pixel, with `padding` clear art pixels around it. */
function gem(scale: number, padding: number): { width: number; height: number; rgba: Buffer } {
  const art = GEM.length + 2 * padding;
  const width = art * scale;
  const rgba = Buffer.alloc(width * width * 4);
  for (let y = 0; y < GEM.length; y++) {
    for (let x = 0; x < GEM[y].length; x++) {
      const token = LEGEND[GEM[y][x]];
      if (!token) continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) put(rgba, width, (x + padding) * scale + dx, (y + padding) * scale + dy, color(token));
    }
  }
  return { width, height: width, rgba };
}

/** One pixel of an RGBA buffer, opaque unless an alpha is given. */
function put(rgba: Buffer, width: number, x: number, y: number, rgb: readonly [number, number, number], alpha = 255): void {
  const at = (y * width + x) * 4;
  rgba[at] = rgb[0];
  rgba[at + 1] = rgb[1];
  rgba[at + 2] = rgb[2];
  rgba[at + 3] = alpha;
}

mkdirSync(OUT, { recursive: true });

// PX-03: one outline pixel of the gem is half transparent. Its color is a token, so only the alpha is wrong.
{
  const { width, height, rgba } = gem(1, 0);
  put(rgba, width, 6, 2, color('neutral.0'), 128);
  writeFileSync(join(OUT, 'px-03-soft-alpha.png'), encodePng(width, height, rgba));
}

console.log('Wrote the bad images to tests/fixtures/pixel-bad-images.');
