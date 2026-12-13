/**
 * The drawing calls of a pixel asset (PIX-02, D-09 path 1): `set`, `hLine`, `vLine`, `rect`, `rectOutline`, `line`, `ellipse` and
 * `floodFill`, each taking a token name and whole numbers, the `mirrorH`, `mirrorV` and `stamp` that move pixels already drawn, and
 * `drawMatrix` (D-09 path 2, packages/pixel/src/ascii.ts) and `fillContours` (D-09 path 3, packages/pixel/src/raster.ts). There is no call that takes a color, a fractional coordinate, an angle or an alpha, so a drawing
 * cannot express a gradient, a blend or a soft edge, and a float is an Error that names the argument, never a silent rounding.
 *
 * A call that reaches past the buffer is clipped, as drawing past an edge is. A rectangle covers `[x, x + w)` by `[y, y + h)`, so
 * `rect(0, 0, 4, 4)` and `rect(4, 0, 4, 4)` cover columns 0 to 7 with no gap and no overlap. Calls apply in call order: where two
 * draw the same pixel, the later one wins. A width, height or length of 0 draws nothing and is not an error.
 */

import { IndexedBuffer, MAX_BUFFER_SIDE } from './buffer.js';
import { drawMatrixInto } from './ascii.js';
import type { Palette } from './palette.js';
import { fillContours, type Contour, type FillRule } from './raster.js';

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
  /**
   * The ellipse inscribed in the box `[x, x + w)` by `[y, y + h)`, by the integer midpoint method: its outline, or all of it when
   * `fill` is true. A side of 1 is a line, 1 by 1 is one pixel. `w` and `h` are at most 8192.
   */
  ellipse(x: number, y: number, w: number, h: number, token: T, fill?: boolean): void;
  /**
   * Recolors the region of pixels around `(x, y)` that share its index, 4-connected (up, down, left, right, never diagonal). It
   * uses an explicit stack, so a large region cannot overflow the call stack, and gives the same result on every run. A seed outside
   * the buffer, or one that already has the token's color, changes nothing.
   */
  floodFill(x: number, y: number, token: T): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` left to right; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorH(x?: number, y?: number, w?: number, h?: number): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` top to bottom; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorV(x?: number, y?: number, w?: number, h?: number): void;
  /** Copies `source` onto the buffer with its top left corner at `(x, y)`: index 0 (clear) is skipped, so what is under it stays; clipped at the edges. */
  stamp(source: IndexedBuffer, x: number, y: number): void;
  /**
   * Fills closed outlines by scanline (D-09 path 3, packages/pixel/src/raster.ts): a pixel is filled if its centre is inside under
   * `rule`, with no antialiasing, so a silhouette from a shape's points becomes clean pixels. `contours` are lists of `{ x, y }` points
   * in buffer pixels, for example `shape.regions.map((region) => region.outer)`; with `nonzero` a hole is a contour of opposite winding.
   */
  fillContours(contours: ReadonlyArray<Contour>, rule: FillRule, token: T): void;
  /**
   * Draws an ASCII matrix: one string per row, each character a pixel, `legend` mapping a character to a token. `.` is clear unless
   * the legend gives it a token. Rows of different lengths, or a character the legend lacks, are an Error that names the row and the
   * character; an empty matrix draws nothing. The top left of the matrix is at `(ox, oy)`, default `(0, 0)`.
   */
  drawMatrix(rows: readonly string[], legend: Readonly<Record<string, T>>, ox?: number, oy?: number): void;
}

/** Throws unless `value` is a whole number within the range a drawing may name; `call` and `argument` say where. */
function whole(call: string, argument: string, value: number, min = -MAX_COORDINATE): number {
  if (!Number.isInteger(value)) {
    throw new Error(`pixel: ${call}: ${argument} must be a whole number, got ${value}: a pixel is addressed by whole coordinates, so round where you mean to`);
  }
  if (value < min || value > MAX_COORDINATE) throw new Error(`pixel: ${call}: ${argument} must be from ${min} to ${MAX_COORDINATE}, got ${value}`);
  return value;
}

/** Calls `plot(x, y)` for the pixels of the outline of the ellipse in the box with inclusive corners `(x0, y0)` and `(x1, y1)` (Zingl's integer midpoint). Some points come more than once. */
function plotEllipse(x0: number, y0: number, x1: number, y1: number, plot: (x: number, y: number) => void): void {
  let a = x1 - x0;
  const b = y1 - y0;
  let b1 = b & 1;
  let dx = 4 * (1 - a) * b * b;
  let dy = 4 * (b1 + 1) * a * a;
  let error = dx + dy + b1 * a * a;
  y0 += (b + 1) >> 1;
  y1 = y0 - b1;
  a = 8 * a * a;
  b1 = 8 * b * b;
  do {
    plot(x1, y0);
    plot(x0, y0);
    plot(x0, y1);
    plot(x1, y1);
    const doubled = 2 * error;
    if (doubled <= dy) {
      y0++;
      y1--;
      dy += a;
      error += dy;
    }
    if (doubled >= dx || 2 * error > dy) {
      x0++;
      x1--;
      dx += b1;
      error += dx;
    }
  } while (x0 <= x1);
  // A flat ellipse (one pixel across) stops early: finish its ends.
  while (y0 - y1 <= b) {
    plot(x0 - 1, y0);
    plot(x1 + 1, y0++);
    plot(x0 - 1, y1);
    plot(x1 + 1, y1--);
  }
}

/** The drawing calls of a buffer, painting with the tokens of a palette. */
export function createDrawing<T extends string = string>(buffer: IndexedBuffer, palette: Palette): Drawing<T> {
  const put = (x: number, y: number, index: number) => {
    if (buffer.contains(x, y)) buffer.data[y * buffer.width + x] = index;
  };
  const fillBox = (x: number, y: number, w: number, h: number, index: number) => {
    const x0 = Math.max(x, 0);
    const y0 = Math.max(y, 0);
    const x1 = Math.min(x + w, buffer.width);
    const y1 = Math.min(y + h, buffer.height);
    for (let row = y0; row < y1; row++) buffer.data.fill(index, row * buffer.width + x0, row * buffer.width + Math.max(x0, x1));
  };
  /** The box of a flip: the whole buffer when no argument is given, else a box that lies inside the buffer. */
  const flipBox = (call: string, args: [number?, number?, number?, number?]) => {
    const [x = 0, y = 0] = args;
    const w = args[2] ?? buffer.width - x;
    const h = args[3] ?? buffer.height - y;
    whole(call, 'x', x);
    whole(call, 'y', y);
    whole(call, 'w', w, 0);
    whole(call, 'h', h, 0);
    if (x < 0 || y < 0 || x + w > buffer.width || y + h > buffer.height) {
      throw new Error(`pixel: ${call}: the box (${x}, ${y}) ${w}x${h} reaches past the ${buffer.width}x${buffer.height} buffer: a flip needs the whole box inside it`);
    }
    return { x, y, w, h };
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
      fillBox(x, y, length, 1, palette.index(token));
    },
    vLine(x, y, length, token) {
      whole('vLine', 'x', x);
      whole('vLine', 'y', y);
      whole('vLine', 'length', length, 0);
      fillBox(x, y, 1, length, palette.index(token));
    },
    rect(x, y, w, h, token) {
      whole('rect', 'x', x);
      whole('rect', 'y', y);
      whole('rect', 'w', w, 0);
      whole('rect', 'h', h, 0);
      fillBox(x, y, w, h, palette.index(token));
    },
    rectOutline(x, y, w, h, token) {
      whole('rectOutline', 'x', x);
      whole('rectOutline', 'y', y);
      whole('rectOutline', 'w', w, 0);
      whole('rectOutline', 'h', h, 0);
      const index = palette.index(token);
      if (w <= 2 || h <= 2) return fillBox(x, y, w, h, index);
      fillBox(x, y, w, 1, index);
      fillBox(x, y + h - 1, w, 1, index);
      fillBox(x, y + 1, 1, h - 2, index);
      fillBox(x + w - 1, y + 1, 1, h - 2, index);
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
    ellipse(x, y, w, h, token, fill = false) {
      whole('ellipse', 'x', x);
      whole('ellipse', 'y', y);
      whole('ellipse', 'w', w, 0);
      whole('ellipse', 'h', h, 0);
      if (w > MAX_BUFFER_SIDE || h > MAX_BUFFER_SIDE) throw new Error(`pixel: ellipse: w and h are at most ${MAX_BUFFER_SIDE}, got ${w} and ${h}`);
      if (typeof fill !== 'boolean') throw new Error(`pixel: ellipse: fill is true or false, got ${String(fill)}`);
      const index = palette.index(token);
      if (w === 0 || h === 0) return;
      // One pixel across or down is a line: the midpoint walk below starts from two sides that are one.
      if (w === 1 || h === 1) return fillBox(x, y, w, h, index);
      if (!fill) return plotEllipse(x, y, x + w - 1, y + h - 1, (px, py) => put(px, py, index));
      const left = new Map<number, number>();
      const right = new Map<number, number>();
      plotEllipse(x, y, x + w - 1, y + h - 1, (px, py) => {
        left.set(py, Math.min(left.get(py) ?? px, px));
        right.set(py, Math.max(right.get(py) ?? px, px));
      });
      for (const [py, from] of left) fillBox(from, py, right.get(py)! - from + 1, 1, index);
    },
    floodFill(x, y, token) {
      whole('floodFill', 'x', x);
      whole('floodFill', 'y', y);
      const index = palette.index(token);
      if (!buffer.contains(x, y)) return;
      const { width, height, data } = buffer;
      const target = data[y * width + x];
      if (target === index) return;
      const stack = [x, y];
      while (stack.length) {
        const cy = stack.pop()!;
        const cx = stack.pop()!;
        if (data[cy * width + cx] !== target) continue;
        let from = cx;
        let to = cx;
        while (from > 0 && data[cy * width + from - 1] === target) from--;
        while (to < width - 1 && data[cy * width + to + 1] === target) to++;
        data.fill(index, cy * width + from, cy * width + to + 1);
        for (const ny of [cy - 1, cy + 1]) {
          if (ny < 0 || ny >= height) continue;
          let inRun = false;
          for (let nx = from; nx <= to; nx++) {
            const open = data[ny * width + nx] === target;
            if (open && !inRun) stack.push(nx, ny);
            inRun = open;
          }
        }
      }
    },
    mirrorH(...args) {
      const { x, y, w, h } = flipBox('mirrorH', args);
      for (let row = y; row < y + h; row++) reverseRun(buffer.data, row * buffer.width + x, w);
    },
    mirrorV(...args) {
      const { x, y, w, h } = flipBox('mirrorV', args);
      for (let top = 0; top < Math.floor(h / 2); top++) {
        const a = (y + top) * buffer.width + x;
        const b = (y + h - 1 - top) * buffer.width + x;
        const held = buffer.data.slice(a, a + w);
        buffer.data.copyWithin(a, b, b + w);
        buffer.data.set(held, b);
      }
    },
    stamp(source, x, y) {
      whole('stamp', 'x', x);
      whole('stamp', 'y', y);
      if (!(source instanceof IndexedBuffer)) throw new Error('pixel: stamp: source is an IndexedBuffer, the pixels to copy');
      for (let row = 0; row < source.height; row++) {
        for (let column = 0; column < source.width; column++) {
          const index = source.data[row * source.width + column];
          if (index !== 0) put(x + column, y + row, index);
        }
      }
    },
    fillContours(contours, rule, token) {
      fillContours(buffer, contours, rule, palette.index(token));
    },
    drawMatrix(rows, legend, ox = 0, oy = 0) {
      whole('drawMatrix', 'ox', ox);
      whole('drawMatrix', 'oy', oy);
      drawMatrixInto(rows, legend, ox, oy, palette, put);
    },
  };
}

/** Reverses `length` bytes of `data` from `start`, in place. */
function reverseRun(data: Uint8Array, start: number, length: number): void {
  for (let a = start, b = start + length - 1; a < b; a++, b--) {
    const held = data[a];
    data[a] = data[b];
    data[b] = held;
  }
}
