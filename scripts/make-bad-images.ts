/**
 * Writes the bad images of the exact pixel rules the engine cannot break (D-25), and two controls with nothing wrong: PNGs as an outside tool could make them, each
 * bad image breaking one rule of the pixel direction and no other, to be judged by `npm run check -- tests/fixtures/pixel --image <png>`.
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
import { IndexedBuffer, outline } from '@diorama/pixel';
import { parseStyleLock } from '@diorama/schema';
import { parseColor } from '@diorama/core/color';
import { encodeIndexedPng, encodePng } from '../apps/cli/png.js';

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

/** The body of a 16 x 16 gem: a body (`r`), a shade (`d`) and a highlight (`h`) on a clear ground (`.`). Fixed, so every image starts the same. */
const BODY = [
  '................',
  '................',
  '................',
  '......rrrr......',
  '...rrrhhrrr.....',
  '...rrhrrrrrr....',
  '..rrrrrrrrrrrr..',
  '..rrrrrrrrrrrd..',
  '..rrrrrrrrrrdd..',
  '..rrrrrrrrdddr..',
  '...rrrrrdddddr..',
  '...rrdddddrr....',
  '......ddd.......',
  '................',
  '................',
  '................',
];

/**
 * The gem: the body with the outline pass's line (`o`) around it, in the one color of the outline token, so the line is one pixel thick with no
 * double. The pass runs on a buffer of indices (1 body, 2 line) and the rows are written back as characters, so the gem is the same on every run.
 */
const GEM: string[] = (() => {
  const buffer = new IndexedBuffer(BODY[0].length, BODY.length);
  BODY.forEach((row, y) => [...row].forEach((char, x) => buffer.set(x, y, char === '.' ? 0 : char.charCodeAt(0) & 0x7f)));
  const body = new Uint8Array(buffer.data);
  outline(buffer, { mode: 'single', color: 255 });
  return BODY.map((row, y) => [...row].map((char, x) => (buffer.get(x, y) === 255 && body[y * buffer.width + x] === 0 ? 'o' : char)).join(''));
})();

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

// PX-01: one body pixel is one step off a token of the palette, the kind of near miss a resize or another tool leaves. Alpha is binary.
{
  const { width, height, rgba } = gem(1, 0);
  const [r, g, b] = color('red.2');
  put(rgba, width, 7, 3, [r, g, b + 1]);
  writeFileSync(join(OUT, 'px-01-off-palette.png'), encodePng(width, height, rgba));
}

/**
 * A sheet written at scale 2, indexed like the exporter's, with its atlas: every art pixel is a 2x2 block. With `defect`, one pixel of the
 * highlight is drawn at half the pixel size (PX-04); without it the sheet is the control. The atlas says scale 2, with the one cell on the
 * grid (position and size multiples of 2).
 */
function scaledGem(name: string, defect: boolean): void {
  const scale = 2;
  const padding = 1;
  const art = GEM.length + 2 * padding;
  const width = art * scale;
  const order = ['neutral.0', 'red.2', 'red.1', 'red.3', 'neutral.5'];
  const indices = new Uint8Array(width * width);
  for (let y = 0; y < GEM.length; y++) {
    for (let x = 0; x < GEM[y].length; x++) {
      const token = LEGEND[GEM[y][x]];
      if (!token) continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) indices[((y + padding) * scale + dy) * width + (x + padding) * scale + dx] = order.indexOf(token) + 1;
    }
  }
  // The highlight block of art pixel (7, 4): its top right image pixel is another color, so the block is not one pixel of the art.
  if (defect) indices[(4 + padding) * scale * width + (7 + padding) * scale + 1] = order.indexOf('neutral.5') + 1;
  writeFileSync(join(OUT, `${name}.png`), encodeIndexedPng(width, width, indices, order.map(color)));
  const cell = GEM.length;
  const atlas = {
    meta: {
      project: 'pixel',
      mode: 'strip',
      frameCount: 1,
      pivot: { x: (cell / 2) * scale, y: (cell - 1) * scale, logical: { x: cell / 2, y: cell - 1 } },
      frameWidth: cell * scale,
      frameHeight: cell * scale,
      fps: 5,
      width,
      height: width,
      scale,
      format: 'png',
      image: `${name}.png`,
      filter: 'nearest',
      displayScale: 3,
      padding: padding * scale,
    },
    frames: {
      frame_0: {
        x: padding * scale,
        y: padding * scale,
        width: cell * scale,
        height: cell * scale,
        logical: { x: padding, y: padding, width: cell, height: cell },
      },
    },
  };
  writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(atlas, null, 2)}\n`);
}

// PX-04: the scale 2 sheet with one detail at half the pixel size.
scaledGem('px-04-mixed-scale', true);

// The controls: the same gem with nothing wrong, at scale 1 (RGBA) and at scale 2 (indexed, with its atlas). Each must pass every check, so a
// bad image is bad for its one defect and not for how it was made.
{
  const { width, height, rgba } = gem(1, 0);
  writeFileSync(join(OUT, 'control-1x.png'), encodePng(width, height, rgba));
}
scaledGem('control-2x', false);

console.log('Wrote the bad images to tests/fixtures/pixel-bad-images.');
