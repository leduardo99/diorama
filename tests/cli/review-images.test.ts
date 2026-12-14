/**
 * The review images on RGBA (CHK-08, D-26, T-02-88): gray, silhouette, flipped, one to one, side by side, filmstrip and onion skin, each exact on a
 * small picture drawn in text (`.` clear, letters the colors) and identical on a second run, made of whole numbers with no float color math and
 * no verdict; the 4096 px limit is checked before a buffer is made; and the clips of any direction's atlas are read from where each role puts them.
 */

import assert from 'node:assert/strict';
import { clipsOfAtlas } from '../../apps/cli/review/clips.js';
import {
  GHOST_ALPHA, MAX_REVIEW_SIDE, ReviewSizeError, crop, enlarged, extremes, filmstrip, fittingZoom, flipped, gray, layColumn, layRow, lumaOf, middleGray, oneToOne, onBackground, onionSkin, pictureOf,
  sideBySide, silhouette, type Picture, type Rgb,
} from '../../apps/cli/review/images.js';

console.log('🧪 Checking the RGBA review images ...\n');

const RED: Rgb = [200, 40, 30];
const GREEN: Rgb = [20, 160, 60];
const BLUE: Rgb = [30, 60, 220];
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** The letters of a picture drawn in text: `.` is clear, `r`, `g` and `b` are opaque, `h` is a half-transparent red. */
const LETTERS: Record<string, readonly number[]> = { '.': [0, 0, 0, 0], r: [...RED, 255], g: [...GREEN, 255], b: [...BLUE, 255], h: [...RED, 128] };

function draw(rows: string[]): Picture {
  const data = new Uint8Array(rows[0].length * rows.length * 4);
  rows.forEach((text, y) => [...text].forEach((letter, x) => { assert.ok(letter in LETTERS, `unknown letter ${letter}`); data.set(LETTERS[letter], (y * rows[0].length + x) * 4); }));
  return pictureOf(rows[0].length, rows.length, data);
}

/** A picture as text again; a pixel that is none of the letters is `?`. */
function text(picture: Picture): string[] {
  const rows: string[] = [];
  for (let y = 0; y < picture.height; y++) {
    let line = '';
    for (let x = 0; x < picture.width; x++) {
      const pixel = [...picture.data.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4)];
      line += Object.entries(LETTERS).find(([, rgba]) => rgba.every((v, i) => v === pixel[i]))?.[0] ?? '?';
    }
    rows.push(line);
  }
  return rows;
}

const solid = (width: number, height: number, color: Rgb): Picture => pictureOf(width, height, Uint8Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : color[i % 4])));
const same = (a: Picture, b: Picture) => assert.deepEqual([a.width, a.height, [...a.data]], [b.width, b.height, [...b.data]]);
const pixelAt = (picture: Picture, x: number, y: number): number[] => [...picture.data.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4)];

// onBackground: the integers of the written formula (s * a + g * (255 - a)) / 255, rounded to the nearest, a half up; alpha 0 is the ground, 255 the pixel.
{
  const ground: Rgb = [100, 120, 140];
  const result = onBackground(draw(['.hr']), ground);
  assert.deepEqual(pixelAt(result, 0, 0), [100, 120, 140, 255], 'clear is the ground');
  const mix = (s: number, g: number) => Math.trunc((s * 128 + g * 127 + 127) / 255);
  assert.deepEqual(pixelAt(result, 1, 0), [mix(200, 100), mix(40, 120), mix(30, 140), 255], 'alpha 128 is the exact mix');
  assert.deepEqual(pixelAt(result, 2, 0), [200, 40, 30, 255], 'alpha 255 is the pixel');
  const faint = (s: number, g: number) => Math.trunc((s * 1 + g * 254 + 127) / 255);
  assert.deepEqual(pixelAt(onBackground(pictureOf(1, 1, Uint8Array.of(7, 9, 11, 1)), ground), 0, 0), [faint(7, 100), faint(9, 120), faint(11, 140), 255], 'alpha 1 is the exact mix too');
  same(onBackground(draw(['hrg']), ground), onBackground(draw(['hrg']), ground));
}

// lumaOf: integer weights 299, 587 and 114 per mille.
{
  assert.equal(lumaOf(WHITE), 255);
  assert.equal(lumaOf(BLACK), 0);
  assert.equal(lumaOf([255, 0, 0]), 76, '299 * 255 / 1000 = 76.2');
  assert.equal(lumaOf([0, 255, 0]), 150, '587 * 255 / 1000 = 149.7 rounds to 150');
  assert.equal(lumaOf([0, 0, 255]), 29, '114 * 255 / 1000 = 29.07');
  assert.deepEqual(extremes([RED, BLACK, WHITE, GREEN]), { dark: BLACK, light: WHITE });
  assert.deepEqual(middleGray([BLACK, WHITE]), [127, 127, 127]);
  assert.throws(() => extremes([]), /no color/);
}

// gray: each pixel its integer luma, alpha kept, R = G = B.
{
  const source = draw(['r.h', 'gbr']);
  const result = gray(source);
  for (let i = 0; i < source.data.length; i += 4) {
    const v = lumaOf([source.data[i], source.data[i + 1], source.data[i + 2]]);
    assert.deepEqual([...result.data.subarray(i, i + 4)], [v, v, v, source.data[i + 3]]);
  }
  same(gray(source), gray(source));
}

// silhouette: the ink at the cell's own alpha, so on the ground a pixel lies on the line from the ground to the ink.
{
  const result = silhouette(draw(['r.h', '.bg']), BLACK);
  assert.deepEqual(pixelAt(result, 0, 0), [0, 0, 0, 255]);
  assert.deepEqual(pixelAt(result, 1, 0), [0, 0, 0, 0], 'clear stays clear');
  assert.deepEqual(pixelAt(result, 2, 0), [0, 0, 0, 128], 'a soft pixel keeps its softness');
  const ground: Rgb = [130, 130, 130];
  const on = onBackground(result, ground);
  assert.deepEqual(pixelAt(on, 0, 0), [0, 0, 0, 255]);
  assert.deepEqual(pixelAt(on, 1, 0), [130, 130, 130, 255]);
  const soft = pixelAt(on, 2, 0);
  assert.ok(soft[0] === soft[1] && soft[1] === soft[2] && soft[0] > 0 && soft[0] < 130, 'between the ink and the ground');
}

// flipped mirrors the columns, twice is the picture; one-to-one is a copy; crop cuts a box.
{
  const source = draw(['rg.', 'b.r']);
  assert.deepEqual(text(flipped(source)), ['.gr', 'r.b']);
  same(flipped(flipped(source)), source);
  const copy = oneToOne(source);
  same(copy, source);
  copy.data[0] = 1;
  assert.notEqual(source.data[0], 1, 'one to one is a new buffer');
  assert.deepEqual(text(crop(draw(['rgb.', '.rgb']), 1, 0, 2, 2)), ['gb', 'rg']);
  assert.throws(() => crop(source, 2, 0, 2, 1), /does not lie inside/);
}

// enlarged repeats every pixel factor x factor times; the limit is checked before the buffer is made.
{
  assert.deepEqual(text(enlarged(draw(['r.', '.g']), 3)), ['rrr...', 'rrr...', 'rrr...', '...ggg', '...ggg', '...ggg']);
  same(enlarged(draw(['rg']), 1), draw(['rg']));
  assert.throws(() => enlarged(solid(1500, 1, RED), 3), (err: unknown) => err instanceof ReviewSizeError && err.width === 4500 && /4500x3/.test(err.message));
  assert.throws(() => enlarged(draw(['r']), 0), /whole number/);
  assert.equal(fittingZoom(1550, 1806, 4), 2);
  assert.equal(fittingZoom(500, 500, 4), 4);
  assert.equal(fittingZoom(1024, 1024, 4), 4);
  assert.equal(fittingZoom(1025, 10, 4), 3);
  assert.equal(fittingZoom(5000, 10, 4), 0, 'too large even at 1');
  assert.equal(MAX_REVIEW_SIDE, 4096);
}

// layRow bottom-aligns with a gap; layColumn left-aligns; a picture 5000 px wide is refused by the limit, before any buffer.
{
  assert.deepEqual(text(layRow([draw(['r']), draw(['g', 'g'])], 1)), ['..g', 'r.g']);
  assert.deepEqual(text(layColumn([draw(['r.']), draw(['g'])], 1)), ['r.', '..', 'g.']);
  assert.throws(() => layRow([solid(2500, 1, RED), solid(2500, 1, RED)], 0), (err: unknown) => err instanceof ReviewSizeError && err.width === 5000 && err.height === 1 && /5000x1 px/.test(err.message));
  assert.throws(() => layColumn([solid(1, 3000, RED), solid(1, 3000, RED)], 2), (err: unknown) => err instanceof ReviewSizeError && err.height === 6002);
  assert.throws(() => layRow([], 0), /no picture/);
  assert.deepEqual(text(filmstrip([draw(['r']), draw(['g']), draw(['b'])], 0)), ['rgb']);
  assert.deepEqual(text(sideBySide(draw(['r']), draw(['g']), 2)), ['r..g']);
}

// onionSkin: the neighbours behind in the two tints at GHOST_ALPHA of their alpha, the frame on top untouched.
{
  const before = draw(['r..']);
  const current = draw(['.g.']);
  const after = draw(['..b']);
  const result = onionSkin(before, current, after, { before: BLACK, after: WHITE });
  assert.deepEqual(pixelAt(result, 0, 0), [0, 0, 0, GHOST_ALPHA], 'before: dark, at the fixed alpha');
  assert.deepEqual(pixelAt(result, 1, 0), [...GREEN, 255], 'the current frame is on top, in its own colors');
  assert.deepEqual(pixelAt(result, 2, 0), [255, 255, 255, GHOST_ALPHA], 'after: light, at the fixed alpha');
  const lone = onionSkin(null, current, null, { before: BLACK, after: WHITE });
  assert.deepEqual(text(lone), ['.g.']);
  same(lone, current);
  assert.throws(() => onionSkin(draw(['rr']), current, null, { before: BLACK, after: WHITE }), /same size/);
  same(onionSkin(before, current, after, { before: BLACK, after: WHITE }), result);
}

// pictureOf refuses bytes that are not width * height * 4.
assert.throws(() => pictureOf(2, 2, new Uint8Array(15)), /need 16 bytes/);

// clipsOfAtlas: each role says its clips and its loop in its own place.
{
  const character = { meta: { animations: { idle: [0, 1, 2, 3, 3, 4] }, data: { role: 'character', clip: 'idle', loop: true } }, frames: {} };
  assert.deepEqual(clipsOfAtlas(character, 5), [{ name: 'idle', columns: [0, 1, 2, 3, 4], loop: true }], 'a hold is one frame; the loop is data.loop');
  const two = { meta: { animations: { walk: [0, 1], run: [2, 3] }, data: { role: 'character', loop: false } }, frames: {} };
  assert.deepEqual(clipsOfAtlas(two, 4).map((clip) => [clip.name, clip.columns, clip.loop]), [['walk', [0, 1], false], ['run', [2, 3], false]]);
  const door = { meta: { data: { role: 'scenery', clip: { name: 'opening', loop: false } } }, frames: {} };
  assert.deepEqual(clipsOfAtlas(door, 4), [{ name: 'opening', columns: [0, 1, 2, 3], loop: false }], 'a clip sheet of living scenery: data.clip.loop');
  const effect = { meta: { data: { role: 'vfx', effect: { loop: true } } }, frames: {} };
  assert.deepEqual(clipsOfAtlas(effect, 3), [{ name: '', columns: [0, 1, 2], loop: true }], 'an effect: data.effect.loop');
  assert.deepEqual(clipsOfAtlas({ meta: { data: { role: 'prop' } }, frames: {} }, 1), [], 'a still prop has no clip: the command uses its whole row');
  assert.deepEqual(clipsOfAtlas(null, 3), []);
  assert.deepEqual(clipsOfAtlas({ meta: { animations: { odd: ['x', -1] } } }, 2), [], 'columns that are not columns are not a clip');
}

console.log('✨ review images passed.\n');
