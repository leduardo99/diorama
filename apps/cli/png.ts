/**
 * PNG in and out without a dependency. Out: 8-bit RGBA, which is what the export writes, and 8-bit indexed for a pixel sheet
 * (`encodeIndexedPng`). In: every common 8-bit file, so a
 * swatch picture or a reference image from any editor reads (color types 0, 2, 3, 4 and 6; 1, 2 and 4 bits for types 0 and 3),
 * not interlaced. `inspect` and `contact` read sheets with it, the trimmed export (apps/cli/trim.ts) writes its pages with it,
 * and the palette import (apps/cli/palette-import.ts) reads swatches with it.
 */

import { deflateSync, inflateSync } from 'node:zlib';

export interface Decoded {
  width: number;
  height: number;
  /** 3 (RGB, a type 2 file as it is) or 4 (RGBA: type 6 as it is, types 0, 3 and 4 expanded). */
  channels: number;
  pixels: Buffer;
  /** A palette file (type 3) also gives its indices, row after row, and its PLTE bytes (red, green, blue per entry), as written. */
  indices?: Uint8Array;
  palette?: Buffer;
}

/**
 * The size a PNG's header declares, read before anything is inflated, or null for bytes that do not start with a PNG header. A small
 * file can declare a huge picture, so every reader of a file it did not make checks this against its own limit first (T-02-29).
 */
export function declaredPngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || bytes.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The raw size a file may declare: a few bytes of header must not be able to ask for gigabytes. */
const MAX_RAW_BYTES = 1 << 30;

/** The samples per pixel of each color type: gray, RGB, a palette index, gray with alpha, RGBA. */
const SAMPLES: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * Decodes a PNG of color type 0 (gray), 2 (RGB), 3 (palette, with its tRNS alpha), 4 (gray and alpha) or 6 (RGBA), 8-bit, or
 * 1, 2 or 4 bits for types 0 and 3. Types 0, 3 and 4 are expanded to RGBA (`channels` 4); types 2 and 6 keep their own channels.
 * Throws an Error that says what it cannot read: 16-bit and interlaced files, a file cut short, an index past the palette.
 */
export function decodePng(buffer: Buffer): Decoded {
  const signature = buffer.subarray(0, 8).toString('hex');
  if (signature !== '89504e470d0a1a0a') throw new Error('not a PNG file.');

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let palette: Buffer | undefined;
  let transparency: Buffer | undefined;
  const idat: Buffer[] = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    if (offset + 12 + length > buffer.length) throw new Error('the PNG is cut short.');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      const interlace = data[12];
      if (bitDepth === 16) throw new Error('16-bit PNG is not supported (8 bits per channel at most).');
      if (SAMPLES[colorType] === undefined) throw new Error(`PNG color type ${colorType} is not supported (gray, RGB, palette, gray with alpha and RGBA are).`);
      const depths = colorType === 0 || colorType === 3 ? [1, 2, 4, 8] : [8];
      if (!depths.includes(bitDepth)) throw new Error(`${bitDepth}-bit PNG is not supported for color type ${colorType}.`);
      if (interlace !== 0) throw new Error('interlaced PNG is not supported.');
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (colorType < 0) throw new Error('the PNG has no header.');
  if (colorType === 3 && !palette) throw new Error('a palette PNG without its palette.');

  const bitsPerPixel = SAMPLES[colorType] * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const step = Math.max(1, bitsPerPixel >> 3);
  const expected = height * (stride + 1);
  if (!(width > 0 && height > 0) || expected > MAX_RAW_BYTES) throw new Error(`a ${width}x${height} PNG is too large to read.`);
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected });
  } catch {
    throw new Error('the PNG is cut short or its pixel data is damaged.');
  }
  if (raw.length < expected) throw new Error('the PNG is cut short.');
  const rows = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= step ? rows[y * stride + x - step] : 0;
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= step ? rows[(y - 1) * stride + x - step] : 0;
      let value = raw[src + x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) value += paeth(left, up, upLeft);
      rows[y * stride + x] = value & 255;
    }
  }

  if (colorType === 6) return { width, height, channels: 4, pixels: rows };
  if (colorType === 2) return { width, height, channels: 3, pixels: rows };

  // Types 0, 3 and 4 become RGBA: a sample of fewer bits is read as an index or scaled to 8 bits.
  const pixels = Buffer.alloc(width * height * 4);
  const indices = colorType === 3 ? new Uint8Array(width * height) : undefined;
  const max = (1 << bitDepth) - 1;
  // A gray file's tRNS names one gray value that is clear.
  const clearGray = colorType === 0 && transparency && transparency.length >= 2 ? transparency.readUInt16BE(0) : -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      if (colorType === 4) {
        const gray = rows[y * stride + x * 2];
        pixels[out] = pixels[out + 1] = pixels[out + 2] = gray;
        pixels[out + 3] = rows[y * stride + x * 2 + 1];
        continue;
      }
      let sample: number;
      if (bitDepth === 8) {
        sample = rows[y * stride + x];
      } else {
        const bit = x * bitDepth;
        sample = (rows[y * stride + (bit >> 3)] >> (8 - bitDepth - (bit & 7))) & max;
      }
      if (colorType === 0) {
        const gray = Math.round((sample * 255) / max);
        pixels[out] = pixels[out + 1] = pixels[out + 2] = gray;
        pixels[out + 3] = sample === clearGray ? 0 : 255;
      } else {
        if (sample * 3 + 2 >= palette!.length) throw new Error(`the PNG uses palette index ${sample}, past the ${palette!.length / 3} colors of its palette.`);
        indices![y * width + x] = sample;
        pixels[out] = palette![sample * 3];
        pixels[out + 1] = palette![sample * 3 + 1];
        pixels[out + 2] = palette![sample * 3 + 2];
        pixels[out + 3] = transparency && sample < transparency.length ? transparency[sample] : 255;
      }
    }
  }
  return { width, height, channels: 4, pixels, ...(indices ? { indices, palette: Buffer.from(palette!) } : {}) };
}

function paeth(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  return pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One PNG chunk: length, type, data and the CRC of type and data. */
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export interface EncodeOptions {
  /**
   * Row filters: 'none' writes the bytes as they are (fast, for review images); 'adaptive' picks, for each row, the
   * filter whose bytes sum smallest, as encoders do, so deflate finds more to compress (for exported pages).
   */
  filter?: 'none' | 'adaptive';
  /** zlib level, 0 to 9. */
  level?: number;
}

/** Encodes RGBA pixels as an 8-bit RGBA PNG. The same pixels always give the same bytes. */
export function encodePng(width: number, height: number, rgba: Buffer, { filter = 'none', level }: EncodeOptions = {}): Buffer {
  const chunk = pngChunk;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const candidate = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    const out = y * (stride + 1);
    if (filter === 'none') {
      rgba.copy(raw, out + 1, row, row + stride);
      continue;
    }
    let bestSum = Infinity;
    for (let type = 0; type <= 4; type++) {
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const value = rgba[row + x];
        const left = x >= 4 ? rgba[row + x - 4] : 0;
        const up = y > 0 ? rgba[row - stride + x] : 0;
        const upLeft = y > 0 && x >= 4 ? rgba[row - stride + x - 4] : 0;
        const predicted = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : paeth(left, up, upLeft);
        const byte = (value - predicted) & 255;
        candidate[x] = byte;
        sum += byte < 128 ? byte : 256 - byte;
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) {
        bestSum = sum;
        raw[out] = type;
        candidate.copy(raw, out + 1);
      }
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, level === undefined ? {} : { level })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Encodes palette indices as an 8-bit indexed PNG (color type 3): IHDR, PLTE, tRNS, IDAT, IEND, in that order. Index 0 is clear
 * and `colors` are the opaque entries from index 1: the PLTE holds a black entry 0 and then `colors`, and a one-byte tRNS makes
 * entry 0 transparent (the entries past a tRNS are opaque), so a pixel is nothing or one color, never a blend. Rows are unfiltered and
 * deflated at level 6, so the same indices and colors always give the same bytes. `decodePng` reads the file back as RGBA.
 */
export function encodeIndexedPng(width: number, height: number, indices: Uint8Array, colors: ReadonlyArray<readonly [number, number, number]>): Buffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error(`an indexed PNG is a whole number of pixels wide and high, got ${width}x${height}.`);
  if (indices.length !== width * height) throw new Error(`an indexed PNG of ${width}x${height} takes ${width * height} indices, got ${indices.length}.`);
  if (colors.length > 255) throw new Error(`an indexed PNG holds at most 255 colors besides the clear one, got ${colors.length}.`);
  for (const [i, color] of colors.entries()) {
    if (color.length !== 3 || color.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) throw new Error(`color ${i + 1} of the palette is not a red, green and blue of whole numbers from 0 to 255.`);
  }
  const plte = Buffer.alloc((colors.length + 1) * 3);
  colors.forEach((color, i) => Buffer.from(color).copy(plte, (i + 1) * 3));
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = indices[y * width + x];
      if (index > colors.length) throw new Error(`the pixel at (${x}, ${y}) uses palette index ${index}, past the ${colors.length} colors of its palette.`);
      raw[y * (width + 1) + 1 + x] = index;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', ihdr),
    pngChunk('PLTE', plte),
    pngChunk('tRNS', Buffer.from([0])),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
