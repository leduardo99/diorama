/**
 * Judging a normal map in its pixels (VOL-02, D-14): is every pixel inside the picture's mask a unit normal that faces the viewer, is every
 * pixel outside it the neutral normal, and does the map say which way its Y runs. A normal is stored as `(n * 0.5 + 0.5) * 255` in the
 * red, green and blue bytes. The numbers here are Diorama's own conventions, held in `NORMAL_LIMITS` so a check and its explanation read the
 * same: the length tolerance is what 8-bit rounding allows (the step is 2/255 per axis, so a length is never further than 0.008 from 1),
 * with room to spare; `z` must be above 0 because a surface the viewer sees faces the viewer.
 *
 * Typed arrays in, a list of located problems out: the same map gives the same list, with no clock and no random.
 */

/** Which way a normal map's Y runs: `y-up` is OpenGL's (green high when the surface faces the top of the screen), `y-down` is DirectX's. */
export type NormalConvention = 'y-up' | 'y-down';

/** The numbers a normal map is judged by. */
export const NORMAL_LIMITS = {
  /** The most a decoded normal's length may differ from 1. */
  lengthTolerance: 0.02,
  /** The most a channel of a pixel outside the mask may differ from the neutral normal's (128, 128, 255). */
  neutralTolerance: 1,
  /**
   * An edge-on surface inside a cell, away from its outline, is a part turned inside out (a bent tube or loft whose normals point into it reads as an
   * edge-on rainbow). A pixel is edge-on below this z (the engine lifts a surface that is edge-on or turned away to 0.05), away from the outline when no pixel
   * within `radius` is outside the surface, and a cell is judged when it has `minSurface` surface pixels. Past `share` of those pixels, a cell is reported.
   * Clean exports measure 0.9% at most in a cell; a tube turned inside out 3.9% and more.
   */
  edgeOn: { z: 0.12, radius: 3, minSurface: 200, share: 0.025 },
} as const;

/** The normal that faces the viewer, as the bytes of a pixel that has no surface (`(0, 0, 1)` encoded). */
export const NEUTRAL_NORMAL_BYTES: readonly [number, number, number] = [128, 128, 255];

/** The kinds of problem a normal map has. */
export type NormalMapIssueCode = 'size' | 'convention' | 'not-unit' | 'z-not-positive' | 'not-neutral';

/** One kind of problem in a map: the first pixel that has it, and how many pixels do. */
export interface NormalMapIssue {
  code: NormalMapIssueCode;
  /** The first pixel (row after row) with the problem; 0, 0 for a problem of the whole map. */
  x: number;
  y: number;
  /** How many pixels have it. */
  count: number;
  /** What is wrong and what to do, ready to print. */
  message: string;
}

/** A normal's three components, 8-bit bytes to -1..1. */
export function decodeNormal(r: number, g: number, b: number): [number, number, number] {
  return [(r / 255) * 2 - 1, (g / 255) * 2 - 1, (b / 255) * 2 - 1];
}

/** The alpha plane of an image with 3 or 4 channels, one byte per pixel (an image with no alpha is opaque everywhere). */
export function alphaPlaneOf(pixels: ArrayLike<number>, channels: number): Uint8Array {
  const count = Math.floor(pixels.length / channels);
  const plane = new Uint8Array(count);
  for (let i = 0; i < count; i++) plane[i] = channels === 4 ? pixels[i * 4 + 3] : 255;
  return plane;
}

/**
 * The problems of a normal map, or an empty list when it is valid.
 *
 * `normal` is the map's RGBA bytes and `colorAlpha` the alpha plane (one byte per pixel) of the color picture it belongs to, both `width` by `height`.
 * A pixel where the color picture has alpha above 0 is inside the mask: its normal must have a length within `NORMAL_LIMITS.lengthTolerance` of 1
 * and `z` above 0. A pixel outside the mask must be the neutral normal. `convention` is the flag the map carries; a map with none (or one that is not
 * `y-up` or `y-down`) is refused, because a reader cannot know which way its Y runs.
 */
export function normalMapIssues(
  normal: ArrayLike<number>,
  colorAlpha: ArrayLike<number>,
  width: number,
  height: number,
  convention: string | undefined,
): NormalMapIssue[] {
  const issues: NormalMapIssue[] = [];
  if (convention !== 'y-up' && convention !== 'y-down') {
    issues.push({ code: 'convention', x: 0, y: 0, count: 1, message: `the map does not say which way its Y runs (convention ${convention === undefined ? 'is missing' : `"${convention}"`}): record "y-up" or "y-down" with the map` });
  }
  if (normal.length !== width * height * 4 || colorAlpha.length !== width * height) {
    issues.push({ code: 'size', x: 0, y: 0, count: 1, message: `the normal map is ${normal.length / 4} pixels and the color picture ${colorAlpha.length}, but the sheet is ${width}x${height} (${width * height}): a map has the size of its sheet` });
    return issues;
  }
  const found = new Map<NormalMapIssueCode, NormalMapIssue>();
  const note = (code: NormalMapIssueCode, x: number, y: number, message: () => string) => {
    const seen = found.get(code);
    if (seen) seen.count++;
    else found.set(code, { code, x, y, count: 1, message: message() });
  };
  const [nr, ng, nb] = NEUTRAL_NORMAL_BYTES;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const r = normal[i * 4];
      const g = normal[i * 4 + 1];
      const b = normal[i * 4 + 2];
      if (colorAlpha[i] === 0) {
        const t = NORMAL_LIMITS.neutralTolerance;
        if (Math.abs(r - nr) > t || Math.abs(g - ng) > t || Math.abs(b - nb) > t) {
          note('not-neutral', x, y, () => `pixel ${x},${y} is outside the picture but holds ${r},${g},${b}: outside the mask a map is the neutral normal ${nr},${ng},${nb}`);
        }
        continue;
      }
      const [nx, ny, nz] = decodeNormal(r, g, b);
      const length = Math.hypot(nx, ny, nz);
      if (Math.abs(length - 1) > NORMAL_LIMITS.lengthTolerance) {
        note('not-unit', x, y, () => `pixel ${x},${y} decodes to a normal of length ${length.toFixed(3)} (${r},${g},${b}): a normal has length 1 within ${NORMAL_LIMITS.lengthTolerance}`);
      }
      if (nz <= 0) {
        note('z-not-positive', x, y, () => `pixel ${x},${y} decodes to z ${nz.toFixed(3)} (${r},${g},${b}): a surface the viewer sees faces the viewer, so z is above 0`);
      }
    }
  }
  issues.push(...found.values());
  return issues;
}

/** The bytes of the textures a sheet and its maps take in the video memory of a game: RGBA8, no mipmaps, so `width * height * 4` for the color and again for each map. */
export function textureMemoryOf(width: number, height: number, mapCount: number): number {
  return width * height * 4 * (1 + mapCount);
}


/** A cell of a sheet, in pixels. */
export interface EdgeOnCell {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A cell that has too much edge-on surface away from its outline: how much of its surface, and how many pixels. */
export interface EdgeOnFinding {
  /** The index of the cell in the list that was given. */
  cell: number;
  share: number;
  surface: number;
}

/**
 * The cells of a normal map whose surface is edge-on in its middle, not only at its rim (see `NORMAL_LIMITS.edgeOn`). `normal` is the map's RGBA bytes, `width` by
 * `height`. The surface is every pixel that is not the neutral normal, so a map of nothing but neutral pixels has none and no cell is judged. A map that is the
 * right unit length and is wrong only in which way it points passes `normalMapIssues`; this is the measure that tells.
 */
export function edgeOnCells(normal: ArrayLike<number>, width: number, height: number, cells: readonly EdgeOnCell[]): EdgeOnFinding[] {
  const { z: zLimit, radius, minSurface, share: limit } = NORMAL_LIMITS.edgeOn;
  const [nr, ng, nb] = NEUTRAL_NORMAL_BYTES;
  const found: EdgeOnFinding[] = [];
  cells.forEach((cell, index) => {
    const [x0, y0] = [Math.max(0, cell.x), Math.max(0, cell.y)];
    const [x1, y1] = [Math.min(width, cell.x + cell.width), Math.min(height, cell.y + cell.height)];
    const onSurface = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      return normal[i] !== nr || normal[i + 1] !== ng || normal[i + 2] !== nb;
    };
    let surface = 0;
    let edgeOn = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (!onSurface(x, y)) continue;
        surface++;
        if (decodeNormal(normal[(y * width + x) * 4], normal[(y * width + x) * 4 + 1], normal[(y * width + x) * 4 + 2])[2] >= zLimit) continue;
        let outline = false;
        for (let dy = -radius; dy <= radius && !outline; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const [xx, yy] = [x + dx, y + dy];
            if (xx < x0 || yy < y0 || xx >= x1 || yy >= y1 || !onSurface(xx, yy)) {
              outline = true;
              break;
            }
          }
        }
        if (!outline) edgeOn++;
      }
    }
    if (surface >= minSurface && edgeOn / surface > limit) found.push({ cell: index, share: edgeOn / surface, surface });
  });
  return found;
}
