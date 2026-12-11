/**
 * The drawing calls of a pixel asset (PIX-02, D-09 path 1): `set`, `hLine`, `vLine`, `rect`, `rectOutline` and `line`, each taking a
 * token name and whole numbers. There is no call that takes a color, a fractional coordinate, an angle or an alpha, so a drawing
 * cannot express a gradient, a blend or a soft edge, and a float is an Error that names the argument, never a silent rounding.
 *
 * A call that reaches past the buffer is clipped, as drawing past an edge is. A rectangle covers `[x, x + w)` by `[y, y + h)`.
 */

import { IndexedBuffer } from './buffer.js';
import type { Palette } from './palette.js';

/** Coordinates and sizes beyond this are refused: they are a typo, and a line that long would not end. */
export const MAX_COORDINATE = 1 << 20;

/** The drawing calls bound to one buffer and its palette. `T` is the union of token names a lock has (a string when it is not known). */
export interface Drawing<T extends string = string> {
  /** Sets one pixel to a token's color. */
  set(x: number, y: number, token: T): void;
  /** A horizontal run of `length` pixels from `(x, y)` to the right. */
  hLine(x: number, y: number, length: number, token: T): void;
  /** A vertical run of `length` pixels from `(x, y)` downward. */
  vLine(x: number, y: number, length: number, token: T): void;
  /** A filled rectangle of `w` by `h` pixels with its top left corner at `(x, y)`. */
  rect(x: number, y: number, w: number, h: number, token: T): void;
  /** The one-pixel outline of a rectangle of `w` by `h` pixels, inside the same box `rect` fills. */
  rectOutline(x: number, y: number, w: number, h: number, token: T): void;
  /** A straight line from `(x0, y0)` to `(x1, y1)`, both ends included (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number, token: T): void;
}

/** Throws unless `value` is a whole number within the range a drawing may name; `call` and `argument` say where. */
function whole(call: string, argument: string, value: number, min = -MAX_COORDINATE): number {
  if (!Number.isInteger(value)) {
    throw new Error(`pixel: ${call}: ${argument} must be a whole number, got ${value}: a pixel is addressed by whole coordinates, so round where you mean to`);
  }
  if (value < min || value > MAX_COORDINATE) throw new Error(`pixel: ${call}: ${argument} must be from ${min} to ${MAX_COORDINATE}, got ${value}`);
  return value;
}

/** The drawing calls of a buffer, painting with the tokens of a palette. */
export function createDrawing<T extends string = string>(buffer: IndexedBuffer, palette: Palette): Drawing<T> {
  const put = (x: number, y: number, index: number) => {
    if (buffer.contains(x, y)) buffer.data[y * buffer.width + x] = index;
  };
  const fill = (x: number, y: number, w: number, h: number, index: number) => {
    const x0 = Math.max(x, 0);
    const y0 = Math.max(y, 0);
    const x1 = Math.min(x + w, buffer.width);
    const y1 = Math.min(y + h, buffer.height);
    for (let row = y0; row < y1; row++) buffer.data.fill(index, row * buffer.width + x0, row * buffer.width + Math.max(x0, x1));
  };
  return {
    set(x, y, token) {
      whole('set', 'x', x);
      whole('set', 'y', y);
      put(x, y, palette.index(token));
    },
    hLine(x, y, length, token) {
      whole('hLine', 'x', x);
      whole('hLine', 'y', y);
      whole('hLine', 'length', length, 0);
      fill(x, y, length, 1, palette.index(token));
    },
    vLine(x, y, length, token) {
      whole('vLine', 'x', x);
      whole('vLine', 'y', y);
      whole('vLine', 'length', length, 0);
      fill(x, y, 1, length, palette.index(token));
    },
    rect(x, y, w, h, token) {
      whole('rect', 'x', x);
      whole('rect', 'y', y);
      whole('rect', 'w', w, 0);
      whole('rect', 'h', h, 0);
      fill(x, y, w, h, palette.index(token));
    },
    rectOutline(x, y, w, h, token) {
      whole('rectOutline', 'x', x);
      whole('rectOutline', 'y', y);
      whole('rectOutline', 'w', w, 0);
      whole('rectOutline', 'h', h, 0);
      const index = palette.index(token);
      if (w <= 2 || h <= 2) return fill(x, y, w, h, index);
      fill(x, y, w, 1, index);
      fill(x, y + h - 1, w, 1, index);
      fill(x, y + 1, 1, h - 2, index);
      fill(x + w - 1, y + 1, 1, h - 2, index);
    },
    line(x0, y0, x1, y1, token) {
      whole('line', 'x0', x0);
      whole('line', 'y0', y0);
      whole('line', 'x1', x1);
      whole('line', 'y1', y1);
      const index = palette.index(token);
      const dx = Math.abs(x1 - x0);
      const dy = -Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1;
      const sy = y0 < y1 ? 1 : -1;
      let error = dx + dy;
      let x = x0;
      let y = y0;
      for (;;) {
        put(x, y, index);
        if (x === x1 && y === y1) break;
        const doubled = 2 * error;
        if (doubled >= dy) {
          error += dy;
          x += sx;
        }
        if (doubled <= dx) {
          error += dx;
          y += sy;
        }
      }
    },
  };
}
