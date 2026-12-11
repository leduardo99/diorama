/**
 * The pixel buffer (PIX-01, D-03): a rectangle of palette indices, one byte each, where index 0 is transparent. Binary alpha is
 * true by construction: a pixel is either nothing or exactly one color of the palette, so a pixel sheet can have no antialiased
 * edge, no semi-transparent pixel and no color outside the palette.
 *
 * The index of a color is its place in the project's palette (`Palette.index`, 1 for the first token of the style lock), never
 * a color value.
 */

/** The largest width or height of a buffer, in pixels: a pixel sheet is small, and a typo should not ask for gigabytes. */
export const MAX_BUFFER_SIDE = 8192;

/** A width by height grid of palette indices; index 0 is transparent. */
export class IndexedBuffer {
  readonly width: number;
  readonly height: number;
  /** The indices, row after row: `data[y * width + x]`. */
  readonly data: Uint8Array;

  constructor(width: number, height: number) {
    for (const [name, value] of [['width', width], ['height', height]] as const) {
      if (!Number.isInteger(value) || value < 1 || value > MAX_BUFFER_SIDE) {
        throw new Error(`pixel: a buffer's ${name} is a whole number from 1 to ${MAX_BUFFER_SIDE}, got ${value}`);
      }
    }
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height);
  }

  /** Whether the pixel is inside the buffer. */
  contains(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** The index at a pixel; 0 (transparent) outside the buffer. */
  get(x: number, y: number): number {
    return this.contains(x, y) ? this.data[y * this.width + x] : 0;
  }

  /** Sets a pixel to an index from 0 to 255; a pixel outside the buffer is clipped (left out), as drawing past an edge is. */
  set(x: number, y: number, index: number): void {
    if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error(`pixel: a pixel is addressed by whole numbers, got (${x}, ${y})`);
    if (!Number.isInteger(index) || index < 0 || index > 255) throw new Error(`pixel: a palette index is a whole number from 0 to 255, got ${index}`);
    if (this.contains(x, y)) this.data[y * this.width + x] = index;
  }
}
