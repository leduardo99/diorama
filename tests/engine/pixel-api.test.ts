/**
 * The pixel drawing API cannot say what pixel art must not be (PIX-02, D-03, D-09): it takes token names of the style lock and whole
 * numbers, so a gradient, a blend, a soft edge or an off-palette color is not something a drawing can write. A float, a CSS color and
 * an unknown token are Errors with a hint. The edges of the palette are held here too: a tie goes to the earlier token, clear snaps to
 * index 0, a lock with no tokens is refused, and a sheet's colors keep the lock's order.
 */

import assert from 'node:assert/strict';
import * as pixel from '@diorama/pixel';
import { IndexedBuffer, createDrawing, definePixelAsset, paletteOf, snapToPalette } from '@diorama/pixel';
import { parseStyleLock } from '@diorama/schema';
import { readFileSync } from 'node:fs';

console.log('🧪 Checking the pixel drawing API ...\n');

const lock = JSON.parse(readFileSync('tests/fixtures/pixel/style.lock.json', 'utf8')) as Parameters<typeof paletteOf>[0] & { palette: { tokens: Record<string, string> } };
const palette = paletteOf(lock);

function drawing(width = 8, height = 8) {
  const buffer = new IndexedBuffer(width, height);
  return { buffer, ...createDrawing(buffer, palette) };
}
const lit = (buffer: IndexedBuffer) => [...buffer.data].filter((index) => index !== 0).length;

// Test 5a: a float names its argument; a color or an unknown token is no token; nothing was drawn by the refused call.
{
  const d = drawing();
  assert.throws(() => d.rect(0.5, 0, 2, 2, 'neutral.1'), /rect: x must be a whole number, got 0\.5/, 'a float x names x');
  assert.throws(() => d.rect(0, 0, 2, 2.25, 'neutral.1'), /rect: h must be a whole number, got 2\.25/, 'a float h names h');
  assert.throws(() => d.set(NaN, 0, 'neutral.1'), /set: x must be a whole number, got NaN/);
  assert.throws(() => d.line(0, 0, Infinity, 3, 'neutral.1'), /line: x1 must be a whole number/);
  assert.throws(() => d.hLine(0, 0, -1, 'neutral.1'), /hLine: length must be from 0/, 'a negative length');
  assert.throws(() => d.rect(0, 0, 2, 2, '#ff0000' as never), /no token "#ff0000": a drawing names a token of style\.lock\.json, never a color/, 'a CSS color is not a token');
  assert.throws(() => d.rect(0, 0, 2, 2, 'rgb(1,2,3)' as never), /never a color/);
  assert.throws(() => d.rect(0, 0, 2, 2, 'neutral.9' as never), /no token "neutral\.9".*"neutral\.0"/, 'an unknown token lists the closest names');
  assert.throws(() => d.set(0, 0, undefined as never), /no token "undefined"/, 'a missing token');
  assert.equal(lit(d.buffer), 0, 'a refused call drew nothing');
}

// Test 5b: what the calls draw: half-open rectangles, outlines inside the same box, Bresenham with both ends, clipping at the edge.
{
  const d = drawing();
  const index = (token: string) => palette.index(token);
  d.rect(1, 1, 3, 2, 'neutral.1');
  assert.equal(lit(d.buffer), 6, 'a 3 by 2 rectangle is 6 pixels');
  assert.equal(d.buffer.get(3, 2), index('neutral.1'), 'covers x + w - 1');
  assert.equal(d.buffer.get(4, 2), 0, 'and not x + w (half open)');
  assert.equal(d.buffer.get(3, 3), 0, 'and not y + h');
  const o = drawing();
  o.rectOutline(0, 0, 4, 4, 'red.1');
  assert.equal(lit(o.buffer), 12, 'a 4 by 4 outline is 12 pixels');
  assert.equal(o.buffer.get(1, 1), 0, 'its inside is clear');
  const l = drawing();
  l.line(0, 0, 5, 2, 'blue.2');
  assert.equal(l.buffer.get(0, 0), index('blue.2'), 'a line has its first end');
  assert.equal(l.buffer.get(5, 2), index('blue.2'), 'and its second');
  assert.equal(lit(l.buffer), 6, 'a line of 6 columns is 6 pixels');
  const back = drawing();
  back.line(5, 2, 0, 0, 'blue.2');
  assert.deepEqual([...back.buffer.data], [...l.buffer.data], 'a line is the same drawn from either end');
  const clip = drawing(4, 4);
  clip.rect(-2, -2, 4, 4, 'green.1');
  clip.hLine(2, 3, 100, 'green.1');
  clip.set(9, 9, 'green.1');
  assert.equal(lit(clip.buffer), 4 + 2, 'drawing past the edge is clipped, not an error');
  const bad = new IndexedBuffer(2, 2);
  assert.throws(() => bad.set(0, 0, 256), /palette index is a whole number from 0 to 255/);
  assert.throws(() => new IndexedBuffer(0, 4), /from 1 to 8192/);
}

// Test 5c: there is nothing to express a gradient, a blend, an alpha or an angle (D-09): not in the package, not in what a drawing is given.
{
  const names = [...Object.keys(pixel), ...Object.keys(drawing()), ...Object.getOwnPropertyNames(IndexedBuffer.prototype)];
  const banned = names.filter((name) => /gradient|blend|alpha|rotat/i.test(name) && name !== 'rotate90');
  assert.deepEqual(banned, [], 'no function named gradient, blend, alpha or rotate (rotate90 aside, which does not exist yet)');
  const asset = definePixelAsset({ lock, width: 2, height: 2, pivot: { x: 0, y: 1 }, render: () => {} });
  const cell = asset.renderCell(0, 0);
  assert.equal(cell.data.every((index) => index === 0), true, 'a cell nobody drew into is all clear');
}

// Test 5d: PIX-02 adjacency edge: a color exactly halfway between two tokens (here, two tokens that hold one color) goes to the earlier one.
{
  const tie = paletteOf({ palette: { tokens: { first: '#808080', second: '#808080', far: '#101010' } } });
  assert.equal(snapToPalette(tie, 0x80, 0x80, 0x80), 1, 'a tie goes to the token the lock declares first');
  assert.equal(snapToPalette(tie, 0x82, 0x80, 0x80), 1, 'a color near both goes to the first of them');
  assert.equal(snapToPalette(tie, 0x12, 0x10, 0x10), 3, 'and one near another token goes to that one');
  const reversed = paletteOf({ palette: { tokens: { second: '#808080', first: '#808080' } } });
  assert.equal(reversed.nameOf(snapToPalette(reversed, 0x80, 0x80, 0x80)), 'second', 'the earlier one is the earlier in lock order, not in name order');
}

// Test 5e: PIX-02 empty edge: a lock with no tokens is refused by the lock schema, and by the palette for a lock that skipped it; clear snaps to 0.
{
  const empty = JSON.parse(readFileSync('tests/fixtures/pixel/style.lock.json', 'utf8'));
  empty.palette.tokens = {};
  empty.palette.ramps = {};
  empty.palette.highlights = [];
  empty.outline = { mode: 'none' };
  const checked = parseStyleLock(JSON.stringify(empty));
  assert.equal(checked.ok, false, 'the lock schema refuses a palette with no tokens');
  if (!checked.ok) assert.ok(checked.lines.some((line) => /palette\.tokens.*at least one token/.test(line)), `and says why:\n${checked.lines.join('\n')}`);
  assert.throws(() => paletteOf(empty), /the palette has no tokens/, 'and so does the palette, before a pixel is drawn');
  assert.throws(() => paletteOf({ palette: { tokens: { a: 'red' } } }), /token "a" is "red", and a token is a #rrggbb color/);
  assert.equal(snapToPalette(palette, 255, 255, 255, 0), 0, 'a fully transparent color is index 0');
  assert.equal(snapToPalette(palette, 255, 255, 255, 127), 0, 'so is one below half');
  assert.notEqual(snapToPalette(palette, 255, 255, 255, 128), 0, 'and a half or more is a color');
  assert.throws(() => snapToPalette(palette, 1.5, 0, 0), /r is a whole number from 0 to 255/);
}

// Test 5f: PIX-02 ordering edge: a token's index is its place in the lock, and a token added at the end moves no other index.
{
  const base = { palette: { tokens: { ink: '#000000', skin: '#aa8866', hair: '#442211' } } };
  const added = { palette: { tokens: { ...base.palette.tokens, extra: '#ffffff' } } };
  const a = paletteOf(base);
  const b = paletteOf(added);
  assert.deepEqual(a.names, ['ink', 'skin', 'hair'], 'names are in lock order');
  for (const name of a.names) assert.equal(b.index(name), a.index(name), `adding a token leaves the index of ${name} where it was`);
  assert.equal(a.index('ink'), 1, 'index 0 is the clear one, so the first token is 1');
}

console.log('✨ pixel API tests passed.\n');
