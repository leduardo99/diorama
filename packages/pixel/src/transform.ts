/**
 * Integer transforms (D-15, PIX-02): the moves a finished buffer may make, each returning a NEW buffer and none touching the one it
 * was given. Pixels are never rotated by an angle or resampled: a quarter turn, a mirror, a whole-number enlargement, a shift, a crop
 * and a margin are all there is, so an indexed picture stays a picture of the same palette indices, with no blended pixel and no new color.
 * An argument that is not a whole number is an Error that names it, never a silent rounding.
 */

import { IndexedBuffer, MAX_BUFFER_SIDE } from './buffer.js';

function whole(call: string, argument: string, value: number): number {
  if (!Number.isInteger(value)) throw new Error(`pixel: ${call}: ${argument} must be a whole number, got ${String(value)}: pixels move by whole steps, so round where you mean to`);
  return value;
}

/** Moves the picture by `(dx, dy)` whole pixels, same size: what leaves the buffer is cut off and what enters is clear. */
export function translate(source: IndexedBuffer, dx: number, dy: number): IndexedBuffer {
  whole('translate', 'dx', dx);
  whole('translate', 'dy', dy);
  const out = new IndexedBuffer(source.width, source.height);
  for (let y = 0; y < source.height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= source.height) continue;
    for (let x = 0; x < source.width; x++) {
      const sx = x - dx;
      if (sx >= 0 && sx < source.width) out.data[y * out.width + x] = source.data[sy * source.width + sx];
    }
  }
  return out;
}

/** The picture flipped left to right. */
export function flipH(source: IndexedBuffer): IndexedBuffer {
  const out = new IndexedBuffer(source.width, source.height);
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) out.data[y * out.width + x] = source.data[y * source.width + (source.width - 1 - x)];
  }
  return out;
}

/** The picture flipped top to bottom. */
export function flipV(source: IndexedBuffer): IndexedBuffer {
  const out = new IndexedBuffer(source.width, source.height);
  for (let y = 0; y < source.height; y++) out.data.set(source.data.subarray((source.height - 1 - y) * source.width, (source.height - y) * source.width), y * out.width);
  return out;
}

/** The picture turned a quarter turn clockwise: a buffer of `width` by `height` becomes one of `height` by `width`. */
export function rotate90(source: IndexedBuffer): IndexedBuffer {
  const out = new IndexedBuffer(source.height, source.width);
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) out.data[x * out.width + (source.height - 1 - y)] = source.data[y * source.width + x];
  }
  return out;
}

/** Every pixel repeated `factor` times across and down, a whole number from 1: a 2x2 picture at 3 is 6x6 with each pixel a 3x3 block. */
export function scaleInt(source: IndexedBuffer, factor: number): IndexedBuffer {
  whole('scaleInt', 'factor', factor);
  if (factor < 1) throw new Error(`pixel: scaleInt: factor must be 1 or more, got ${factor}`);
  if (source.width * factor > MAX_BUFFER_SIDE || source.height * factor > MAX_BUFFER_SIDE) throw new Error(`pixel: scaleInt: ${source.width}x${source.height} at ${factor} would pass ${MAX_BUFFER_SIDE} pixels on a side`);
  const out = new IndexedBuffer(source.width * factor, source.height * factor);
  for (let y = 0; y < out.height; y++) {
    const row = Math.floor(y / factor) * source.width;
    for (let x = 0; x < out.width; x++) out.data[y * out.width + x] = source.data[row + Math.floor(x / factor)];
  }
  return out;
}

/** The part of the picture in the box `[x, x + w)` by `[y, y + h)`, which must lie inside it; the indices are kept. */
export function crop(source: IndexedBuffer, x: number, y: number, w: number, h: number): IndexedBuffer {
  whole('crop', 'x', x);
  whole('crop', 'y', y);
  whole('crop', 'w', w);
  whole('crop', 'h', h);
  if (w < 1 || h < 1 || x < 0 || y < 0 || x + w > source.width || y + h > source.height) {
    throw new Error(`pixel: crop: the box ${w}x${h} at (${x}, ${y}) does not lie inside the ${source.width}x${source.height} buffer`);
  }
  const out = new IndexedBuffer(w, h);
  for (let row = 0; row < h; row++) out.data.set(source.data.subarray((y + row) * source.width + x, (y + row) * source.width + x + w), row * w);
  return out;
}

/** The picture with clear margins of `left`, `top`, `right` and `bottom` pixels (0 or more); `top` follows `left`, `right` follows `left` and `bottom` follows `top` when left out. */
export function pad(source: IndexedBuffer, left: number, top: number = left, right: number = left, bottom: number = top): IndexedBuffer {
  for (const [name, value] of [['left', left], ['top', top], ['right', right], ['bottom', bottom]] as const) {
    whole('pad', name, value);
    if (value < 0) throw new Error(`pixel: pad: ${name} must be 0 or more, got ${value}: crop removes pixels`);
  }
  const out = new IndexedBuffer(source.width + left + right, source.height + top + bottom);
  for (let row = 0; row < source.height; row++) out.data.set(source.data.subarray(row * source.width, (row + 1) * source.width), (row + top) * out.width + left);
  return out;
}
