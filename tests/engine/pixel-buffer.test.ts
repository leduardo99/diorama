/**
 * The whole integer buffer API of `@diorama/pixel` (PIX-01, D-09): lines in every octant, rectangles, the integer midpoint ellipse,
 * the 4-connected flood fill with an explicit stack, the flips, `stamp`, and ASCII matrices with a legend of tokens. Each shape is held
 * as a golden picture (`.` clear, `#` token `a`, `o` token `b`), and the three edges of the requirement are checked by name: two
 * rectangles side by side leave no gap and no overlap, nothing drawn is not an error, and the later call wins where two overlap.
 */

import assert from 'node:assert/strict';
import { IndexedBuffer, createDrawing, definePixelAsset, paletteOf } from '@diorama/pixel';

console.log('🧪 Checking the pixel buffer API ...\n');

const palette = paletteOf({ palette: { tokens: { a: '#ffffff', b: '#ff0000', c: '#00ff00' } } });

/** A buffer and its drawing calls. */
function canvas(width = 7, height = 7) {
  const buffer = new IndexedBuffer(width, height);
  return { buffer, ...createDrawing(buffer, palette) };
}

/** The buffer as rows of text: `.` clear, `#` token a, `o` token b, `+` token c. */
function picture(buffer: IndexedBuffer): string[] {
  const rows: string[] = [];
  for (let y = 0; y < buffer.height; y++) {
    let row = '';
    for (let x = 0; x < buffer.width; x++) row += '.#o+'[buffer.data[y * buffer.width + x]];
    rows.push(row);
  }
  return rows;
}

const lit = (buffer: IndexedBuffer) => buffer.data.reduce((count, index) => count + (index === 0 ? 0 : 1), 0);

// Test 3a: a line in every octant, from the middle of a 7x7 cell to its edges; both ends are drawn.
{
  const goldens: Record<string, string[]> = {
    '6,3': ['.......', '.......', '.......', '...####', '.......', '.......', '.......'],
    '6,0': ['......#', '.....#.', '....#..', '...#...', '.......', '.......', '.......'],
    '3,0': ['...#...', '...#...', '...#...', '...#...', '.......', '.......', '.......'],
    '0,0': ['#......', '.#.....', '..#....', '...#...', '.......', '.......', '.......'],
    '0,3': ['.......', '.......', '.......', '####...', '.......', '.......', '.......'],
    '0,6': ['.......', '.......', '.......', '...#...', '..#....', '.#.....', '#......'],
    '3,6': ['.......', '.......', '.......', '...#...', '...#...', '...#...', '...#...'],
    '6,6': ['.......', '.......', '.......', '...#...', '....#..', '.....#.', '......#'],
    '6,1': ['.......', '......#', '....##.', '...#...', '.......', '.......', '.......'],
    '1,6': ['.......', '.......', '.......', '...#...', '..#....', '..#....', '.#.....'],
  };
  for (const [end, expected] of Object.entries(goldens)) {
    const [x1, y1] = end.split(',').map(Number);
    const c = canvas();
    c.line(3, 3, x1, y1, 'a');
    assert.deepEqual(picture(c.buffer), expected, `the line from (3, 3) to (${end})`);
    // The same line drawn from its other end covers the same pixels (a line has no direction).
    const back = canvas();
    back.line(x1, y1, 3, 3, 'a');
    assert.equal(lit(back.buffer), lit(c.buffer), `the line to (${end}) has the same length from either end`);
  }
  const dot = canvas();
  dot.line(2, 2, 2, 2, 'a');
  assert.deepEqual(picture(dot.buffer).filter((row) => row.includes('#')), ['..#....'], 'a line from a point to itself is that pixel');
}

// Test 3b: rectangles, filled and as an outline; the adjacency edge.
{
  const filled = canvas();
  filled.rect(1, 1, 5, 4, 'a');
  assert.deepEqual(picture(filled.buffer), ['.......', '.#####.', '.#####.', '.#####.', '.#####.', '.......', '.......'], 'a rectangle covers [x, x + w) by [y, y + h)');
  const outline = canvas();
  outline.rectOutline(1, 1, 5, 4, 'a');
  assert.deepEqual(picture(outline.buffer), ['.......', '.#####.', '.#...#.', '.#...#.', '.#####.', '.......', '.......'], 'an outline stays inside the box a fill covers');
  const side = canvas(8, 4);
  side.rect(0, 0, 4, 4, 'a');
  side.rect(4, 0, 4, 4, 'b');
  assert.deepEqual(picture(side.buffer), ['####oooo', '####oooo', '####oooo', '####oooo'], 'rect(0, 0, 4, 4) and rect(4, 0, 4, 4) cover columns 0-7 with no gap');
  assert.equal(lit(side.buffer), 32, 'and no pixel is drawn twice: 4 x 4 x 2 pixels');
  const stacked = canvas(8, 4);
  stacked.rect(0, 0, 4, 4, 'a');
  stacked.rect(3, 0, 4, 4, 'b');
  assert.deepEqual(picture(stacked.buffer), ['###oooo.', '###oooo.', '###oooo.', '###oooo.'], 'where two draws overlap, the later call wins');
}

// Test 3c: the integer midpoint ellipse, outline and filled.
{
  const outline: Record<string, string[]> = {
    '1x1': ['#'],
    '2x2': ['##', '##'],
    '3x3': ['.#.', '#.#', '.#.'],
    '4x4': ['.##.', '#..#', '#..#', '.##.'],
    '5x3': ['.###.', '#...#', '.###.'],
    '7x5': ['..###..', '.#...#.', '#.....#', '.#...#.', '..###..'],
    '1x5': ['#', '#', '#', '#', '#'],
    '6x2': ['######', '######'],
    '7x7': ['..###..', '.#...#.', '#.....#', '#.....#', '#.....#', '.#...#.', '..###..'],
    '2x5': ['##', '##', '##', '##', '##'],
  };
  const filled: Record<string, string[]> = {
    '1x1': ['#'],
    '3x3': ['.#.', '###', '.#.'],
    '4x4': ['.##.', '####', '####', '.##.'],
    '5x3': ['.###.', '#####', '.###.'],
    '7x5': ['..###..', '.#####.', '#######', '.#####.', '..###..'],
    '7x7': ['..###..', '.#####.', '#######', '#######', '#######', '.#####.', '..###..'],
  };
  const draw = (size: string, fill: boolean) => {
    const [w, h] = size.split('x').map(Number);
    const c = canvas(24, 24);
    c.ellipse(0, 0, w, h, 'a', fill);
    return picture(c.buffer).slice(0, h).map((row) => row.slice(0, w));
  };
  for (const [size, expected] of Object.entries(outline)) assert.deepEqual(draw(size, false), expected, `the ${size} ellipse outline`);
  for (const [size, expected] of Object.entries(filled)) assert.deepEqual(draw(size, true), expected, `the ${size} filled ellipse`);

  // Every size from 1x1 to 7x5 (and well beyond): symmetric both ways, inside its box, touching all four sides, and a fill that holds the outline.
  for (let h = 1; h <= 20; h++) {
    for (let w = 1; w <= 20; w++) {
      const rows = draw(`${w}x${h}`, false);
      const whole = draw(`${w}x${h}`, true);
      const name = `the ${w}x${h} ellipse`;
      assert.ok(rows.every((row) => row === [...row].reverse().join('')) && rows.join() === [...rows].reverse().join(), `${name} is symmetric`);
      assert.ok(rows.every((row) => row.includes('#')) && [...rows[0]].every((_, x) => rows.some((row) => row[x] === '#')), `${name} touches every row and column of its box`);
      assert.ok(whole.every((row, y) => [...row].every((pixel, x) => rows[y][x] !== '#' || pixel === '#')), `${name} filled holds its outline`);
      assert.ok(whole.every((row) => /^\.*#+\.*$/.test(row)), `${name} filled is one run in every row`);
    }
  }
  const clipped = canvas(4, 4);
  clipped.ellipse(-2, -2, 8, 8, 'a', true);
  assert.equal(lit(clipped.buffer), 16, 'an ellipse reaching past the buffer is clipped');
  assert.throws(() => canvas().ellipse(0, 0, 3, 3, 'a', 1 as never), /ellipse: fill is true or false/);
  assert.throws(() => canvas().ellipse(0, 0, 8193, 3, 'a'), /ellipse: w and h are at most 8192/);
  assert.throws(() => canvas().ellipse(0, 0, 3.5, 3, 'a'), /ellipse: w must be a whole number/);
}

// Test 3d: the flood fill is 4-connected, uses no recursion, and gives the same result every time.
{
  const ring = canvas();
  ring.rectOutline(0, 0, 7, 7, 'a');
  ring.floodFill(3, 3, 'b');
  assert.deepEqual(picture(ring.buffer), ['#######', '#ooooo#', '#ooooo#', '#ooooo#', '#ooooo#', '#ooooo#', '#######'], 'the inside of a ring fills, the ring stays');
  const outside = canvas(9, 9);
  outside.rectOutline(1, 1, 7, 7, 'a');
  outside.floodFill(0, 0, 'b');
  assert.equal(picture(outside.buffer)[4], 'o#.....#o', 'the outside fills and the inside of the ring does not');

  const diagonal = canvas(4, 4);
  diagonal.line(0, 3, 3, 0, 'a');
  diagonal.floodFill(0, 0, 'b');
  assert.deepEqual(picture(diagonal.buffer), ['ooo#', 'oo#.', 'o#..', '#...'], 'a diagonal wall holds, because the fill never steps diagonally: the other side stays clear');

  const same = canvas();
  same.rect(0, 0, 7, 7, 'a');
  same.floodFill(3, 3, 'a');
  assert.equal(lit(same.buffer), 49, 'filling with the color already there changes nothing');
  const off = canvas();
  off.floodFill(-1, 3, 'a');
  off.floodFill(3, 9, 'a');
  assert.equal(lit(off.buffer), 0, 'a seed outside the buffer changes nothing');

  // A large open area: no recursion, no stack overflow, and the same pixels on every run.
  const big = new IndexedBuffer(512, 512);
  const bigDraw = createDrawing(big, palette);
  bigDraw.floodFill(0, 0, 'c');
  assert.equal(lit(big), 512 * 512, 'a 512x512 area fills');
  const snake = new IndexedBuffer(300, 300);
  const snakeDraw = createDrawing(snake, palette);
  for (let y = 1; y < 300; y += 2) snakeDraw.hLine(y % 4 === 1 ? 0 : 1, y, 299, 'a');
  snakeDraw.floodFill(0, 0, 'b');
  const first = snake.data.slice();
  const again = new IndexedBuffer(300, 300);
  const againDraw = createDrawing(again, palette);
  for (let y = 1; y < 300; y += 2) againDraw.hLine(y % 4 === 1 ? 0 : 1, y, 299, 'a');
  againDraw.floodFill(0, 0, 'b');
  assert.deepEqual(again.data, first, 'a winding corridor fills to the same bytes twice');
  assert.ok(first.includes(2), 'and it did fill');
}

// Test 3e: flips and stamp.
{
  const c = canvas(4, 3);
  c.set(0, 0, 'a');
  c.set(1, 0, 'b');
  c.set(3, 2, 'c');
  c.mirrorH();
  assert.deepEqual(picture(c.buffer), ['..o#', '....', '+...'], 'mirrorH flips the whole buffer left to right');
  c.mirrorV();
  assert.deepEqual(picture(c.buffer), ['+...', '....', '..o#'], 'mirrorV flips it top to bottom');
  c.mirrorV();
  c.mirrorH();
  assert.deepEqual(picture(c.buffer), ['#o..', '....', '...+'], 'two flips of each kind give the picture back');

  const box = canvas(5, 3);
  box.set(1, 0, 'a');
  box.set(2, 0, 'b');
  box.set(3, 0, 'c');
  box.mirrorH(1, 0, 3, 3);
  assert.deepEqual(picture(box.buffer), ['.+o#.', '.....', '.....'], 'a box flips on its own, the rest stays');
  assert.throws(() => box.mirrorH(3, 0, 3, 3), /mirrorH: the box \(3, 0\) 3x3 reaches past the 5x3 buffer/, 'a box past the buffer is an Error, never a flip about another axis');
  box.mirrorV(0, 0, 0, 0);
  assert.deepEqual(picture(box.buffer), ['.+o#.', '.....', '.....'], 'an empty box flips nothing');

  // Index 0 of a stamp is skipped, and the edges clip it.
  const sprite = new IndexedBuffer(3, 3);
  const spriteDraw = createDrawing(sprite, palette);
  spriteDraw.rect(0, 0, 3, 3, 'b');
  sprite.set(1, 1, 0);
  const target = canvas(6, 4);
  target.rect(0, 0, 6, 4, 'a');
  target.stamp(sprite, 1, 1);
  assert.deepEqual(picture(target.buffer), ['######', '#ooo##', '#o#o##', '#ooo##'], 'a stamp copies its pixels and leaves what is under its clear ones');
  const edge = canvas(4, 4);
  edge.stamp(sprite, 2, -1);
  assert.deepEqual(picture(edge.buffer), ['..o.', '..oo', '....', '....'], 'a stamp is clipped at the edges of the buffer');
  assert.throws(() => edge.stamp({} as IndexedBuffer, 0, 0), /stamp: source is an IndexedBuffer/);
}

// Test 3f: the empty edge: nothing drawn is not an error, and a sheet that draws nothing is fully clear.
{
  const c = canvas();
  c.rect(2, 2, 0, 3, 'a');
  c.rect(2, 2, 3, 0, 'a');
  c.rectOutline(1, 1, 0, 0, 'a');
  c.hLine(1, 1, 0, 'a');
  c.vLine(1, 1, 0, 'a');
  c.ellipse(1, 1, 0, 4, 'a', true);
  c.drawMatrix([], {});
  c.drawMatrix([''], {});
  assert.equal(lit(c.buffer), 0, 'a width or length of 0, an empty matrix: nothing is drawn, and nothing throws');
  for (const side of [0, -1, 1.5, NaN]) assert.throws(() => new IndexedBuffer(side, 4), /a buffer's width is a whole number from 1/, `a buffer of width ${side} is refused`);
  assert.throws(() => new IndexedBuffer(4, 0), /a buffer's height is a whole number from 1/);
  const empty = definePixelAsset({ lock: { palette: { tokens: { a: '#ffffff' } } }, width: 3, height: 3, pivot: { x: 1, y: 2 }, render() {} });
  assert.equal(lit(empty.renderCell(0, 0)), 0, 'an asset whose render draws nothing is a clear cell');
}

// Test 3g: the ordering edge: calls apply in order, and the same input gives the same result.
{
  const draw = () => {
    const c = canvas();
    c.rect(0, 0, 7, 7, 'a');
    c.ellipse(0, 0, 7, 7, 'b', true);
    c.line(0, 0, 6, 6, 'c');
    c.floodFill(3, 0, 'b');
    c.mirrorH();
    return c.buffer.data.slice();
  };
  assert.deepEqual(draw(), draw(), 'the same calls give the same pixels on every run');
  const order = canvas(1, 1);
  order.set(0, 0, 'a');
  order.set(0, 0, 'b');
  assert.deepEqual(picture(order.buffer), ['o'], 'the later call wins');
}

// Test 4: ASCII matrices with a legend.
{
  const c = canvas(5, 5);
  c.drawMatrix(['.#.', '#o#', '.#.'], { '#': 'a', o: 'b' }, 1, 1);
  assert.deepEqual(picture(c.buffer), ['.....', '..#..', '.#o#.', '..#..', '.....'], 'a 3x3 matrix draws at its offset, with `.` clear');

  const redefined = canvas(3, 1);
  redefined.rect(0, 0, 3, 1, 'a');
  redefined.drawMatrix(['.x.'], { x: 'b' });
  assert.deepEqual(picture(redefined.buffer), ['#o#'], 'a `.` is clear: it leaves what is under it');
  redefined.drawMatrix(['.x.'], { '.': 'c', x: 'b' });
  assert.deepEqual(picture(redefined.buffer), ['+o+'], 'the legend may give `.` a token');

  const ragged = canvas();
  assert.throws(() => ragged.drawMatrix(['###', '##', '###'], { '#': 'a' }), /row 2 has 2 characters and row 1 has 3/, 'a ragged row names its number');
  assert.equal(lit(ragged.buffer), 0, 'and nothing was drawn before the Error');
  assert.throws(() => ragged.drawMatrix(['#.#', '#?#'], { '#': 'a' }), /row 2, column 2: the character "\?" is not in the legend/, 'a character the legend lacks is named');
  assert.equal(lit(ragged.buffer), 0, 'the first row was not left drawn either');
  assert.throws(() => ragged.drawMatrix(['#'], { ab: 'a' }), /the legend key "ab" is not one character/);
  assert.throws(() => ragged.drawMatrix(['#'], { '#': '#ff0000' }), /no token "#ff0000"/, 'a legend names tokens, never colors');
  assert.throws(() => ragged.drawMatrix(['#'], { '#': 'a' }, 0.5, 0), /drawMatrix: ox must be a whole number/);
  const clipped = canvas(2, 2);
  clipped.drawMatrix(['##', '##'], { '#': 'a' }, 1, 1);
  assert.deepEqual(picture(clipped.buffer), ['..', '.#'], 'a matrix past the edge is clipped');
}

// Test 4b: what a drawing reads of the lock is recorded, and a legend entry the matrix does not use is not read (LOCK-03).
{
  const source = { palette: { tokens: { a: '#ffffff', b: '#ff0000', c: '#00ff00' } }, pixel: { size: 32 }, facings: 4 };
  const asset = (render: Parameters<typeof definePixelAsset>[0]['render']) => definePixelAsset({ lock: source, width: 4, height: 4, pivot: { x: 1, y: 3 }, render });
  const matrix = asset(({ drawMatrix }) => drawMatrix(['##'], { '#': 'a', x: 'b' }));
  matrix.renderCell(0, 0);
  assert.deepEqual(matrix.reads(), ['palette.tokens.a'], 'only the tokens a matrix draws are read');
  const style = asset(({ rect, style: lockStyle }) => rect(0, 0, lockStyle.size === 32 ? 2 : 1, 1, 'c'));
  assert.deepEqual(style.reads(), [], 'nothing is read before a cell is drawn');
  style.renderCell(0, 0);
  assert.deepEqual(style.reads(), ['palette.tokens.c', 'pixel.size'], 'a token and a field of the lock, sorted');
  const whole = asset(({ palette: p }) => void p.size);
  whole.renderCell(0, 0);
  assert.deepEqual(whole.reads(), ['palette.tokens'], 'reading the lists of the palette reads all of it');
}

console.log('✨ pixel buffer tests passed.\n');
