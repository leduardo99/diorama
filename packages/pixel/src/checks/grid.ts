/**
 * What the exact checks read of a sheet and of a lock, in art pixels: the cell as a grid of colors (the image is read at one pixel of
 * every `scale` by `scale` block, which `integer-grid` has already held to be one color), and the lock's tokens, outline and light
 * as numbers a check can compare. Nothing here judges; it only reads, defensively, because a check is also run on a lock a person
 * wrote by hand and on an image another tool made.
 */

import { parseColor } from '@diorama/core/color';
import type { CheckCell, CheckInput } from '@diorama/core/checks';

/** What a grid says of a pixel outside the cell. */
export const OUTSIDE = -2;
/** What a grid says of a clear pixel. */
export const CLEAR = -1;

/** A cell in art pixels: `key` is `CLEAR` for a pixel with alpha 0, otherwise its color as `(r << 16) | (g << 8) | b`. */
export interface CellGrid {
  readonly width: number;
  readonly height: number;
  readonly key: Int32Array;
}

/** The color of a pixel as one number, as the palette checks make it. */
export const rgbKey = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b;

/** The color `#rrggbb` of a key. */
export const hexOfKey = (key: number): string => `#${key.toString(16).padStart(6, '0')}`;

/** The cell of a sheet in art pixels. Only the part of the cell inside the image is read; a pixel that is not alpha 0 is part of the picture (PX-03 judges the soft ones). */
export function gridOf(input: CheckInput, cell: CheckCell): CellGrid {
  const scale = Number.isInteger(input.scale) && input.scale >= 1 ? input.scale : 1;
  // Bytes that are not an RGBA image of the size the input says are not read: an empty cell, nothing to judge.
  const readable = input.pixels.length >= input.width * input.height * 4;
  const width = readable ? Math.max(0, Math.floor(Math.min(cell.width, input.width - cell.x) / scale)) : 0;
  const height = readable ? Math.max(0, Math.floor(Math.min(cell.height, input.height - cell.y) / scale)) : 0;
  const key = new Int32Array(Math.max(0, width * height));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = ((cell.y + y * scale) * input.width + cell.x + x * scale) * 4;
      key[y * width + x] = input.pixels[at + 3] === 0 ? CLEAR : rgbKey(input.pixels[at], input.pixels[at + 1], input.pixels[at + 2]);
    }
  }
  return { width, height, key };
}

/** The key at a pixel: `OUTSIDE` beyond the cell. */
export const keyAt = (grid: CellGrid, x: number, y: number): number => (x < 0 || y < 0 || x >= grid.width || y >= grid.height ? OUTSIDE : grid.key[y * grid.width + x]);

/** Whether a pixel is inside the cell and not clear. */
export const opaqueAt = (grid: CellGrid, x: number, y: number): boolean => keyAt(grid, x, y) >= 0;

/** The four orthogonal steps, up, right, down, left. */
export const ORTHOGONAL: ReadonlyArray<readonly [number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/**
 * Whether a clear pixel is open space beside the picture: inside the cell and not a slit, a clear pixel with something on both of its
 * opposite sides (left and right, or up and down), which a pocket (all four sides) is too. The outline pass leaves such slits where it takes
 * out the line between two shapes or a bend of its line, and the fill pixels beside a slit are not the edge of the picture.
 */
export function openClear(grid: CellGrid, x: number, y: number): boolean {
  if (keyAt(grid, x, y) !== CLEAR) return false;
  if (opaqueAt(grid, x - 1, y) && opaqueAt(grid, x + 1, y)) return false;
  if (opaqueAt(grid, x, y - 1) && opaqueAt(grid, x, y + 1)) return false;
  return true;
}

/** Whether a pixel is on the edge of the picture: not clear, with an open clear pixel on one of its four sides. The cell's own border is not an edge. */
export function boundaryAt(grid: CellGrid, x: number, y: number): boolean {
  return opaqueAt(grid, x, y) && ORTHOGONAL.some(([dx, dy]) => openClear(grid, x + dx, y + dy));
}

/**
 * Whether a pixel is a line pixel of a picture whose outline takes several colors: on the edge of the picture, and either of the outline token's
 * color or with an open clear pixel on one side and, on the opposite side, a pixel of another color that is not itself on the edge (the fill it
 * borders). A fill pixel that the outline pass left exposed beside a bend it took out has fill of its own color behind it, or a line pixel, which
 * is on the edge, so it is not a line pixel.
 */
export function lineAt(grid: CellGrid, x: number, y: number, outlineKey: number | null): boolean {
  const key = keyAt(grid, x, y);
  if (key < 0) return false;
  let open = false;
  for (const [dx, dy] of ORTHOGONAL) {
    if (!openClear(grid, x + dx, y + dy)) continue;
    open = true;
    const behind = keyAt(grid, x - dx, y - dy);
    if (behind >= 0 && behind !== key && !boundaryAt(grid, x - dx, y - dy)) return true;
  }
  return open && key === outlineKey;
}

/** What a check reads of a style lock, with every missing or wrong field left out rather than guessed. */
export interface LockView {
  /** The color of each token, by name. */
  tokens: Map<string, number>;
  /** The colors of the lock's highlight tokens (D-27). */
  highlights: Set<number>;
  /** `outline.mode` when it is one of the three, else null. */
  outlineMode: 'none' | 'single' | 'selective' | null;
  /** The color of `outline.token`, or null when the lock names none or names a token it does not have. */
  outlineKey: number | null;
  /** The `light` of the lock as it reads, for `lightStep`. */
  light: { direction?: string; vector?: readonly number[] } | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The token names and colors of a lock, in the order the lock declares them; a token that is not `#rrggbb` is left out. */
export function tokensOfLock(lock: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const palette = isRecord(lock) ? lock.palette : undefined;
  const tokens = isRecord(palette) ? palette.tokens : undefined;
  if (!isRecord(tokens)) return out;
  for (const [name, hex] of Object.entries(tokens)) {
    if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) continue;
    const { r, g, b } = parseColor(hex);
    out.set(name, rgbKey(r, g, b));
  }
  return out;
}

/** Reads the parts of a lock the outline and orphan checks need. */
export function lockViewOf(lock: unknown): LockView {
  const tokens = tokensOfLock(lock);
  const palette = isRecord(lock) && isRecord(lock.palette) ? lock.palette : {};
  const highlights = new Set<number>();
  if (Array.isArray(palette.highlights)) for (const name of palette.highlights) if (typeof name === 'string' && tokens.has(name)) highlights.add(tokens.get(name)!);
  const outline = isRecord(lock) && isRecord(lock.outline) ? lock.outline : {};
  const mode = outline.mode;
  const outlineMode = mode === 'none' || mode === 'single' || mode === 'selective' ? mode : null;
  const outlineKey = typeof outline.token === 'string' && tokens.has(outline.token) ? tokens.get(outline.token)! : null;
  const light = isRecord(lock) && isRecord(lock.light) ? (lock.light as LockView['light']) : undefined;
  return { tokens, highlights, outlineMode, outlineKey, light };
}
