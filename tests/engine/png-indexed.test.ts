/**
 * The indexed PNG (PIX-03, D-39, D-41): `encodeIndexedPng` writes an 8-bit palette image whose index 0 is clear, `decodePng` reads it
 * back as the RGBA it stands for (so the gate's hashes, `inspect` and `contact` see what they always saw), and the same input always
 * gives the same bytes.
 */

import assert from 'node:assert/strict';
import { decodePng, encodeIndexedPng, encodePng } from '../../apps/cli/png.js';

console.log('🧪 Checking the indexed PNG ...\n');

/** The chunks of a PNG, in file order: its type and data. */
function chunksOf(png: Buffer): Array<{ type: string; data: Buffer }> {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'the PNG signature');
  const chunks: Array<{ type: string; data: Buffer }> = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    chunks.push({ type: png.toString('ascii', offset + 4, offset + 8), data: png.subarray(offset + 8, offset + 8 + length) });
    offset += 12 + length;
  }
  return chunks;
}

const COLORS: Array<[number, number, number]> = [[200, 30, 40], [10, 160, 90], [20, 40, 220]];
const WIDTH = 5;
const HEIGHT = 3;
// Row after row: clear, and each of the three colors, with index 0 in every row.
const INDICES = Uint8Array.from([0, 1, 2, 3, 0, 3, 0, 1, 1, 2, 2, 2, 0, 0, 1]);

// Test 1: the chunks come in the order a decoder expects, tRNS is one byte of 0, and the file decodes to the RGBA that direct expansion gives.
{
  const png = encodeIndexedPng(WIDTH, HEIGHT, INDICES, COLORS);
  const chunks = chunksOf(png);
  assert.deepEqual(chunks.map((c) => c.type), ['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'], 'IHDR, PLTE, tRNS, IDAT, IEND in that order');
  const header = chunks[0].data;
  assert.equal(header.readUInt32BE(0), WIDTH);
  assert.equal(header.readUInt32BE(4), HEIGHT);
  assert.equal(header[8], 8, 'eight bits per index');
  assert.equal(header[9], 3, 'color type 3: a palette');
  assert.equal(header[12], 0, 'not interlaced');
  assert.equal(chunks[1].data.length, (COLORS.length + 1) * 3, 'the PLTE lists the clear entry and the colors given, and no more');
  assert.deepEqual([...chunks[1].data.subarray(3)], COLORS.flat(), 'the colors follow in the order they were given (the lock order)');
  assert.equal(chunks[2].data.length, 1, 'tRNS is one byte: every entry after it is opaque');
  assert.equal(chunks[2].data[0], 0, 'and that byte makes index 0 clear');

  const decoded = decodePng(png);
  assert.equal(decoded.width, WIDTH);
  assert.equal(decoded.height, HEIGHT);
  assert.equal(decoded.channels, 4, 'a palette file reads as RGBA');
  const expected = Buffer.alloc(WIDTH * HEIGHT * 4);
  INDICES.forEach((index, i) => {
    if (index === 0) return;
    expected.set([...COLORS[index - 1], 255], i * 4);
  });
  assert.ok(decoded.pixels.equals(expected), 'the decoded pixels are the direct expansion: index 0 is 0,0,0,0 and the rest opaque');
  assert.deepEqual([...decoded.indices!], [...INDICES], 'the decoder also gives the raw indices');
  assert.deepEqual([...decoded.palette!.subarray(3)], COLORS.flat(), 'and the palette');
  assert.equal(decodePng(encodePng(WIDTH, HEIGHT, expected)).indices, undefined, 'an RGBA file has no indices');
}

// Test 2: the same input twice is the same bytes (D-41).
{
  const a = encodeIndexedPng(WIDTH, HEIGHT, INDICES, COLORS);
  const b = encodeIndexedPng(WIDTH, HEIGHT, Uint8Array.from(INDICES), COLORS.map((c) => [...c] as [number, number, number]));
  assert.ok(a.equals(b), 'two encodings of one input are byte for byte equal');
  const other = encodeIndexedPng(WIDTH, HEIGHT, INDICES, [...COLORS.slice(1), COLORS[0]]);
  assert.ok(!a.equals(other), 'a different palette order is a different file');
}

// Test 2b: what cannot be a pixel sheet is refused with a reason.
{
  assert.throws(() => encodeIndexedPng(2, 2, Uint8Array.from([0, 1, 2, 0]), [[1, 2, 3]]), /index 2, past the 1 colors/, 'an index past the palette');
  assert.throws(() => encodeIndexedPng(2, 2, Uint8Array.from([0, 1, 0]), [[1, 2, 3]]), /takes 4 indices, got 3/, 'a length that is not width times height');
  assert.throws(() => encodeIndexedPng(1, 1, Uint8Array.from([0]), [[1, 2, 256]]), /whole numbers from 0 to 255/, 'a color that is not a byte');
  assert.throws(() => encodeIndexedPng(1, 1, Uint8Array.from([0]), Array.from({ length: 256 }, () => [0, 0, 0] as [number, number, number])), /at most 255 colors/, 'more colors than an index holds');
  assert.throws(() => encodeIndexedPng(0, 1, new Uint8Array(0), []), /whole number of pixels/, 'a sheet with no pixels');
}

console.log('✨ indexed PNG tests passed.\n');
