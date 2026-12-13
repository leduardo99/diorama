/**
 * The review images of `@diorama/pixel` (CHK-08, D-26): gray, silhouette, flipped, one to one, side by side, filmstrip and onion skin, each exact on a
 * small picture drawn in text (`.` clear, letters the colors) and identical on a second run, with no float color math and no verdict in any of them.
 */

import assert from 'node:assert/strict';
import { REVIEW_KINDS as SCHEMA_KINDS } from '@diorama/schema';
import {
  IndexedBuffer, REVIEW_KINDS, cropPicture, enlarged, extremes, filmstrip, flipH, flipped, gray, layColumn, layRow, lumaOf, middleGray, oneToOne, onBackground, onionSkin, pictureOf, shrunk,
  sideBySide, silhouette, unify, type Picture, type Rgb,
} from '@diorama/pixel';

console.log('🧪 Checking the review images ...\n');

const RED: Rgb = [200, 40, 30];
const GREEN: Rgb = [20, 160, 60];
const BLUE: Rgb = [30, 60, 220];
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** The letters of a picture drawn in text, in the order of its colors: `r` is index 1, `g` is 2, `b` is 3. */
const LETTERS = '.rgb';

/** A picture from rows of text; a letter outside `LETTERS` is a mistake in the test. */
function draw(rows: string[], colors: readonly Rgb[] = [RED, GREEN, BLUE]): Picture {
  const buffer = new IndexedBuffer(rows[0].length, rows.length);
  rows.forEach((text, y) => [...text].forEach((letter, x) => { assert.ok(LETTERS.includes(letter), `unknown letter ${letter}`); buffer.data[y * buffer.width + x] = LETTERS.indexOf(letter); }));
  return pictureOf(buffer, colors);
}

/** A picture as text again. */
function text(picture: Picture): string[] {
  const rows: string[] = [];
  for (let y = 0; y < picture.buffer.height; y++) {
    let line = '';
    for (let x = 0; x < picture.buffer.width; x++) line += LETTERS[picture.buffer.data[y * picture.buffer.width + x]] ?? '?';
    rows.push(line);
  }
  return rows;
}

/** A picture of one color from corner to corner, so its own list has only that color. */
function solid(width: number, height: number, color: Rgb): Picture {
  const buffer = new IndexedBuffer(width, height);
  buffer.data.fill(1);
  return pictureOf(buffer, [color]);
}

const same = (a: Picture, b: Picture) => assert.deepEqual([...a.buffer.data, a.buffer.width, a.buffer.height, JSON.stringify(a.colors)], [...b.buffer.data, b.buffer.width, b.buffer.height, JSON.stringify(b.colors)]);

// The two lists of kinds are one list: the schema cannot import the engine, so a test holds them together.
assert.deepEqual([...SCHEMA_KINDS], [...REVIEW_KINDS], 'the rule schema and the pixel package name the same seven review images');
assert.equal(REVIEW_KINDS.length, 7);

// Test 3a, gray: each color becomes its integer luma, the indices stay, and the weights are 299, 587 and 114 per mille.
{
  assert.equal(lumaOf([255, 255, 255]), 255);
  assert.equal(lumaOf([0, 0, 0]), 0);
  assert.equal(lumaOf([255, 0, 0]), 76, '299 * 255 / 1000 = 76.2');
  assert.equal(lumaOf([0, 255, 0]), 150, '587 * 255 / 1000 = 149.7 rounds to 150');
  assert.equal(lumaOf([0, 0, 255]), 29, '114 * 255 / 1000 = 29.07');
  const source = draw(['r.g', 'gbr']);
  const result = gray(source);
  assert.deepEqual(text(result), text(source), 'gray keeps every index');
  assert.deepEqual(result.colors, [[lumaOf(RED), lumaOf(RED), lumaOf(RED)], [lumaOf(GREEN), lumaOf(GREEN), lumaOf(GREEN)], [lumaOf(BLUE), lumaOf(BLUE), lumaOf(BLUE)]]);
  assert.ok(result.colors.every(([r, g, b]) => r === g && g === b), 'every color is a gray');
  same(gray(source), gray(source));
}

// Test 3b, silhouette: every opaque pixel one color, clear stays clear.
{
  const result = silhouette(draw(['r.g', '.bb']), BLACK);
  assert.deepEqual(text(result), ['r.r', '.rr']);
  assert.deepEqual(result.colors, [BLACK]);
}

// Test 3c, flipped equals flipH on the buffer; one-to-one is the identity in a new buffer; flipping twice is the picture.
{
  const source = draw(['rg.', 'b.r']);
  assert.deepEqual([...flipped(source).buffer.data], [...flipH(source.buffer).data]);
  assert.deepEqual(text(flipped(source)), ['.gr', 'r.b']);
  same(flipped(flipped(source)), source);
  const one = oneToOne(source);
  same(one, source);
  assert.notEqual(one.buffer, source.buffer, 'a new buffer, so a later change to it never reaches the sheet');
}


// Test 3d, side by side: two pictures with an integer gap, bottoms on one line, the first picture's indices kept and a new color added after them.
{
  const a = draw(['rg', 'gr']);
  const b = solid(1, 3, BLUE);
  const both = sideBySide(a, b, 1);
  assert.deepEqual([both.buffer.width, both.buffer.height], [4, 3], 'widths and the gap add up, the taller picture sets the height');
  assert.deepEqual(text(both), ['...b', 'rg.b', 'gr.b'], 'the shorter picture stands on the same ground, and a color both pictures have is one color');
  assert.deepEqual(both.colors, [RED, GREEN, BLUE]);
  const dot = new IndexedBuffer(1, 1);
  dot.data[0] = 1;
  const other = sideBySide(a, pictureOf(dot, [WHITE]), 0);
  assert.deepEqual(other.colors, [RED, GREEN, BLUE, WHITE], 'a color the first picture lacks goes after its own');
  assert.deepEqual([...other.buffer.data], [1, 2, 0, 2, 1, 4]);
  assert.throws(() => sideBySide(a, b, 1.5), /gap must be a whole number/);
  assert.throws(() => sideBySide(a, b, -1), /gap must be a whole number of 0 or more/);
  same(sideBySide(a, b, 1), sideBySide(a, b, 1));
}

// Test 1, filmstrip: frames in one row, an integer gap between them, the indices kept, the same bytes twice.
{
  const cells = [draw(['r.', '.r']), draw(['.g', 'g.']), draw(['bb', '..'])];
  const strip = filmstrip(cells, 2);
  assert.deepEqual([strip.buffer.width, strip.buffer.height], [10, 2]);
  assert.deepEqual(text(strip), ['r....g..bb', '.r..g.....'], 'each frame keeps its place in the order given, with two clear columns between');
  assert.deepEqual(strip.colors, [RED, GREEN, BLUE], 'the indices of the frames are the indices of the strip');
  same(strip, filmstrip(cells, 2));
  assert.deepEqual(text(filmstrip([cells[0]], 5)), text(cells[0]), 'a strip of one frame is the frame');
  assert.throws(() => filmstrip([], 1), /no picture to lay out/);
}

// Test 3e, onion skin: the frame before in one tint and the frame after in the other, both under the frame itself.
{
  const tints = { before: BLACK, after: WHITE };
  const ghosted = onionSkin(draw(['r..']), draw(['.g.']), draw(['..b']), tints);
  assert.deepEqual(ghosted.colors, [RED, GREEN, BLUE, BLACK, WHITE], 'the tints join the colors of the frame, after them');
  assert.deepEqual([...ghosted.buffer.data], [4, 2, 5], 'before is the first tint, the frame its own color, after the second tint');
  const overlapped = onionSkin(draw(['.r.']), draw(['.g.']), draw(['.b.']), tints);
  assert.deepEqual([...overlapped.buffer.data], [0, 2, 0], 'the frame is on top where it meets a neighbour');
  const ends = onionSkin(null, draw(['.g.']), draw(['.bb']), tints);
  assert.deepEqual([...ends.buffer.data], [0, 2, 5], 'the first frame of a clip that does not loop has nothing behind it on one side');
  assert.deepEqual([...onionSkin(null, draw(['.g.']), null, tints).buffer.data], [0, 2, 0]);
  assert.throws(() => onionSkin(draw(['rr']), draw(['.g.']), null, tints), /same size/);
  same(ghosted, onionSkin(draw(['r..']), draw(['.g.']), draw(['..b']), tints));
}

// The tools around them: lay out, crop, enlarge, shrink, ground, unify and the two colors the silhouette and the onion skin take.
{
  const a = draw(['rg', 'gr']);
  assert.deepEqual(text(layColumn([draw(['r']), draw(['gg'])], 1)), ['r.', '..', 'gg'], 'a column puts the left edges on one line');
  assert.deepEqual(text(layRow([draw(['r', 'r']), draw(['g'])], 0)), ['r.', 'rg'], 'a row puts the bottoms on one line');
  assert.deepEqual(text(cropPicture(a, 1, 0, 1, 2)), ['g', 'r']);
  assert.throws(() => cropPicture(a, 1, 1, 2, 2), /does not lie inside/);
  assert.deepEqual(text(enlarged(draw(['r.']), 2)), ['rr..', 'rr..']);
  same(shrunk(enlarged(a, 3), 3), a);
  assert.throws(() => shrunk(draw(['rgb']), 2), /not a whole number of blocks/);
  const grounded = onBackground(draw(['r.']), [9, 9, 9]);
  assert.deepEqual(grounded.colors, [RED, GREEN, BLUE, [9, 9, 9]]);
  assert.deepEqual([...grounded.buffer.data], [1, 4]);
  assert.deepEqual([...onBackground(draw(['r.']), GREEN).buffer.data], [1, 2], 'a ground that is already a color is that color');
  const [u0, u1] = unify([draw(['r'], [RED]), draw(['r'], [BLUE])]);
  assert.deepEqual(u0.colors, [RED, BLUE]);
  assert.deepEqual([...u0.buffer.data, ...u1.buffer.data], [1, 2], 'the first picture keeps index 1, the second one is moved to the index of its color');
  const many = (offset: number) => pictureOf(new IndexedBuffer(1, 1), Array.from({ length: 200 }, (_, i): Rgb => [offset, i, 0]));
  assert.throws(() => unify([many(1), many(2)]), /at most 255/);
  assert.deepEqual(extremes([RED, WHITE, BLACK, BLUE]), { dark: BLACK, light: WHITE });
  assert.deepEqual(extremes([[10, 10, 10], [10, 10, 10]]), { dark: [10, 10, 10], light: [10, 10, 10] });
  assert.deepEqual(middleGray([BLACK, WHITE]), [127, 127, 127], 'the middle by integer luma, rounded down');
  assert.throws(() => extremes([]), /no color/);
  assert.throws(() => pictureOf(a.buffer, [RED]), /past the 1 colors/);
  assert.throws(() => pictureOf(a.buffer, [[1, 2, 300], GREEN, BLUE]), /whole numbers from 0 to 255/);
}

// No review image takes a measured threshold or returns a pass, a fail or a score: each is a picture and nothing else.
{
  const source = draw(['rg', 'bb']);
  for (const made of [gray(source), silhouette(source, BLACK), flipped(source), oneToOne(source), sideBySide(source, source, 1), filmstrip([source, source], 1), onionSkin(null, source, null, { before: BLACK, after: WHITE })]) {
    assert.deepEqual(Object.keys(made).sort(), ['buffer', 'colors'], 'a review image is its buffer and its colors, and carries no verdict');
  }
}

console.log('✨ review images passed.\n');
