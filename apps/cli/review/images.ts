/**
 * The review images (CHK-08, D-26), on RGBA: the pictures an agent and its user LOOK AT to judge what no exact check can judge, and never a verdict.
 * Each one answers one question of a judgment rule: does the value read (gray), does the shape read (silhouette), is it right when mirrored
 * (flipped), does it read at the size it is shown (one to one), does it belong with its set (side by side), does the motion read (filmstrip) and is
 * its spacing even (onion skin). They work on any sheet of any direction: a sheet of flat colors with an ink line, a painted or lit one with
 * semi-transparent edges and thousands of colors.
 *
 * A picture is `width`, `height` and `data`, straight-alpha RGBA bytes, four per pixel, row after row, the way `decodePng` and `encodePng` count. Every
 * function is pure and made of whole numbers, returns a NEW picture and touches no input, so the same picture gives the same bytes twice, on every
 * machine: the gray image uses the integer luma weights 299, 587 and 114 per mille, and a pixel is put over another with one integer rounding written
 * once (`over`). Nothing here reads the disk or the clock.
 *
 * Sizes are bounded (T-02-88): a laid-out or enlarged picture whose side would pass `MAX_REVIEW_SIDE` is an error raised BEFORE its buffer is allocated.
 */

import { decodePng } from '../png.js';

/** Red, green and blue, whole numbers from 0 to 255. */
export type Rgb = readonly [number, number, number];

/** A picture: straight-alpha RGBA bytes, `width * height * 4` of them. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** The longest side, in pixels, of any review image: a larger one is a typo of the zoom or a sheet to look at in parts, and a buffer must stay a size a laptop holds. */
export const MAX_REVIEW_SIDE = 4096;

/** The alpha, out of 255, of the neighbours behind a frame in the onion skin: strong enough to read, light enough that the frame on top still does. */
export const GHOST_ALPHA = 160;

/** A picture that would be longer than `MAX_REVIEW_SIDE` on a side. It names the size it would have had, for the message that says what to narrow. */
export class ReviewSizeError extends Error {
  constructor(readonly width: number, readonly height: number, what: string) {
    super(`${what} would be ${width}x${height} px, and a review image is at most ${MAX_REVIEW_SIDE} px on a side`);
    this.name = 'ReviewSizeError';
  }
}

function whole(call: string, argument: string, value: number, least: number): number {
  if (!Number.isInteger(value) || value < least) throw new Error(`review: ${call}: ${argument} must be a whole number of ${least} or more, got ${String(value)}`);
  return value;
}

/** Throws a `ReviewSizeError` when a picture of this size would pass the limit; called before any buffer of that size is made. */
function fits(width: number, height: number, what: string): void {
  if (width > MAX_REVIEW_SIDE || height > MAX_REVIEW_SIDE) throw new ReviewSizeError(width, height, what);
}

/** A picture of RGBA bytes; a length that is not `width * height * 4` is an Error. The bytes are not copied. */
export function pictureOf(width: number, height: number, data: Uint8Array): Picture {
  whole('pictureOf', 'width', width, 1);
  whole('pictureOf', 'height', height, 1);
  if (data.length !== width * height * 4) throw new Error(`review: pictureOf: ${width}x${height} pixels need ${width * height * 4} bytes, got ${data.length}`);
  return { width, height, data };
}

/** A new picture of one size with every pixel clear. */
function blank(width: number, height: number): Picture {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

/** The picture of a PNG of any color type `decodePng` reads (gray, RGB, palette, gray and alpha, RGBA): a type with no alpha is opaque. Throws the decoder's own message. */
export function pictureOfPng(png: Uint8Array): Picture {
  const { width, height, channels, pixels } = decodePng(Buffer.from(png));
  if (channels === 4) return pictureOf(width, height, new Uint8Array(pixels));
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = pixels[i * 3];
    data[i * 4 + 1] = pixels[i * 3 + 1];
    data[i * 4 + 2] = pixels[i * 3 + 2];
    data[i * 4 + 3] = 255;
  }
  return pictureOf(width, height, data);
}

/** The part of the picture inside the box `[x, x + w)` by `[y, y + h)`. */
export function crop(picture: Picture, x: number, y: number, w: number, h: number): Picture {
  for (const [name, value] of [['x', x], ['y', y], ['w', w], ['h', h]] as const) whole('crop', name, value, name === 'w' || name === 'h' ? 1 : 0);
  if (x + w > picture.width || y + h > picture.height) throw new Error(`review: crop: the box ${w}x${h} at (${x}, ${y}) does not lie inside the ${picture.width}x${picture.height} picture`);
  const out = blank(w, h);
  for (let row = 0; row < h; row++) out.data.set(picture.data.subarray(((y + row) * picture.width + x) * 4, ((y + row) * picture.width + x + w) * 4), row * w * 4);
  return out;
}

/** How light a color is, a whole number from 0 to 255: weights of 299, 587 and 114 per mille, rounded half up, with no float color math. */
export function lumaOf(color: Rgb): number {
  return Math.trunc((299 * color[0] + 587 * color[1] + 114 * color[2] + 500) / 1000);
}

/** The darkest and the lightest of some colors by `lumaOf`, the first of equals winning: the two tokens the silhouette and the onion skin are drawn with. */
export function extremes(colors: readonly Rgb[]): { dark: Rgb; light: Rgb } {
  if (colors.length === 0) throw new Error('review: extremes: there is no color to choose the darkest and the lightest from');
  let dark = colors[0];
  let light = colors[0];
  for (const color of colors) {
    if (lumaOf(color) < lumaOf(dark)) dark = color;
    if (lumaOf(color) > lumaOf(light)) light = color;
  }
  return { dark, light };
}

/** The gray of the middle between the darkest and the lightest of some colors: the one flat ground the review images sit on. */
export function middleGray(colors: readonly Rgb[]): Rgb {
  const { dark, light } = extremes(colors);
  const value = (lumaOf(dark) + lumaOf(light)) >> 1;
  return [value, value, value];
}

/** The same picture with every color replaced by its gray (`lumaOf`), alpha kept: the value test. */
export function gray(picture: Picture): Picture {
  const out = blank(picture.width, picture.height);
  for (let i = 0; i < picture.data.length; i += 4) {
    const value = lumaOf([picture.data[i], picture.data[i + 1], picture.data[i + 2]]);
    out.data[i] = value;
    out.data[i + 1] = value;
    out.data[i + 2] = value;
    out.data[i + 3] = picture.data[i + 3];
  }
  return out;
}

/** Every pixel in one color, `ink`, at the alpha it had: the shape alone, with the softness of its edge kept. */
export function silhouette(picture: Picture, ink: Rgb): Picture {
  const out = blank(picture.width, picture.height);
  for (let i = 0; i < picture.data.length; i += 4) {
    out.data[i] = ink[0];
    out.data[i + 1] = ink[1];
    out.data[i + 2] = ink[2];
    out.data[i + 3] = picture.data[i + 3];
  }
  return out;
}

/** The picture mirrored left to right. */
export function flipped(picture: Picture): Picture {
  const out = blank(picture.width, picture.height);
  for (let y = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++) out.data.set(picture.data.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4), (y * picture.width + (picture.width - 1 - x)) * 4);
  }
  return out;
}

/** The picture exactly as it is, in a new buffer: the look at the pixels as exported, one pixel of the image for one pixel of the screen, with no enlargement. */
export function oneToOne(picture: Picture): Picture {
  return { width: picture.width, height: picture.height, data: new Uint8Array(picture.data) };
}

/** The picture with every pixel `factor` times as big (a whole number from 1), nearest neighbour; over the size limit is a `ReviewSizeError`, before anything is allocated. */
export function enlarged(picture: Picture, factor: number): Picture {
  whole('enlarged', 'factor', factor, 1);
  fits(picture.width * factor, picture.height * factor, `the picture enlarged ${factor} times`);
  if (factor === 1) return oneToOne(picture);
  const out = blank(picture.width * factor, picture.height * factor);
  const stride = out.width * 4;
  for (let y = 0; y < picture.height; y++) {
    const first = y * factor * stride;
    for (let x = 0; x < picture.width; x++) {
      const pixel = picture.data.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4);
      for (let k = 0; k < factor; k++) out.data.set(pixel, first + (x * factor + k) * 4);
    }
    for (let k = 1; k < factor; k++) out.data.copyWithin(first + k * stride, first, first + stride);
  }
  return out;
}

/** The largest whole factor from 1 to `most` at which both sides stay within `MAX_REVIEW_SIDE`, or 0 when even 1 does not: how much an image is enlarged unless asked otherwise. */
export function fittingZoom(width: number, height: number, most: number): number {
  for (let factor = most; factor >= 1; factor--) if (width * factor <= MAX_REVIEW_SIDE && height * factor <= MAX_REVIEW_SIDE) return factor;
  return 0;
}

/** `value` out of 255 times `weight` out of 255, rounded to the nearest, a half going up: the one rounding of every blend. */
const div255 = (value: number): number => Math.trunc((value + 127) / 255);

/**
 * One pixel (`r`, `g`, `b`, `a`, straight alpha) put over the pixel of `target` at byte `at`, the result written to `target`. In whole numbers: the
 * result's alpha is `sa + da * (255 - sa) / 255` and each color the alpha-weighted mix of the two, divided once and rounded to the nearest, a half going
 * up. Over an opaque target (the ground) this is `(s * a + g * (255 - a)) / 255`.
 */
function over(target: Uint8Array, at: number, r: number, g: number, b: number, a: number): void {
  if (a === 0) return;
  const da = target[at + 3];
  const weight = a * 255 + da * (255 - a);
  target[at] = Math.trunc((2 * (r * a * 255 + target[at] * da * (255 - a)) + weight) / (2 * weight));
  target[at + 1] = Math.trunc((2 * (g * a * 255 + target[at + 1] * da * (255 - a)) + weight) / (2 * weight));
  target[at + 2] = Math.trunc((2 * (b * a * 255 + target[at + 2] * da * (255 - a)) + weight) / (2 * weight));
  target[at + 3] = div255(weight);
}

/** The picture with its clear and soft pixels put over a flat `color`: every review image is shown on one ground, so nothing depends on the viewer's own background. The result is opaque. */
export function onBackground(picture: Picture, color: Rgb): Picture {
  const out = blank(picture.width, picture.height);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = color[0];
    out.data[i + 1] = color[1];
    out.data[i + 2] = color[2];
    out.data[i + 3] = 255;
    over(out.data, i, picture.data[i], picture.data[i + 1], picture.data[i + 2], picture.data[i + 3]);
  }
  return out;
}

/** Pictures laid in one row, `gap` clear pixels apart, their bottoms on one line (what stands on the ground stands on the same ground). */
export function layRow(pictures: readonly Picture[], gap: number): Picture {
  if (pictures.length === 0) throw new Error('review: layRow: there is no picture to lay out');
  whole('layRow', 'gap', gap, 0);
  const width = pictures.reduce((sum, picture) => sum + picture.width, 0) + gap * (pictures.length - 1);
  const height = Math.max(...pictures.map((picture) => picture.height));
  fits(width, height, `${pictures.length} pictures laid in a row`);
  const out = blank(width, height);
  let x = 0;
  for (const picture of pictures) {
    const top = height - picture.height;
    for (let y = 0; y < picture.height; y++) out.data.set(picture.data.subarray(y * picture.width * 4, (y + 1) * picture.width * 4), ((top + y) * width + x) * 4);
    x += picture.width + gap;
  }
  return out;
}

/** Pictures laid in one column, `gap` clear pixels apart, their left edges on one line. */
export function layColumn(pictures: readonly Picture[], gap: number): Picture {
  if (pictures.length === 0) throw new Error('review: layColumn: there is no picture to lay out');
  whole('layColumn', 'gap', gap, 0);
  const width = Math.max(...pictures.map((picture) => picture.width));
  const height = pictures.reduce((sum, picture) => sum + picture.height, 0) + gap * (pictures.length - 1);
  fits(width, height, `${pictures.length} pictures laid in a column`);
  const out = blank(width, height);
  let y = 0;
  for (const picture of pictures) {
    for (let r = 0; r < picture.height; r++) out.data.set(picture.data.subarray(r * picture.width * 4, (r + 1) * picture.width * 4), ((y + r) * width) * 4);
    y += picture.height + gap;
  }
  return out;
}

/** The frames of a clip in one row, `gap` apart, in the order given: the motion as a strip, to be read left to right. */
export function filmstrip(cells: readonly Picture[], gap: number): Picture {
  return layRow(cells, gap);
}

/** Two pictures next to each other, `gap` apart: a piece against the piece it must belong with. */
export function sideBySide(a: Picture, b: Picture, gap: number): Picture {
  return layRow([a, b], gap);
}

/**
 * Frame `current` with its neighbours behind it: every drawn pixel of `before` in the `tints.before` color, then every drawn pixel of `after` in the
 * `tints.after` color, each at `GHOST_ALPHA` of its own alpha, then `current` in its own colors on top. Where the three overlap the motion is slow,
 * where the ghosts part it is fast; an even step reads as ghosts of one distance on both sides. Either neighbour may be absent (the first frame of a
 * clip that does not loop has no `before`). The three must be the same size.
 */
export function onionSkin(before: Picture | null, current: Picture, after: Picture | null, tints: { before: Rgb; after: Rgb }): Picture {
  const { width, height } = current;
  for (const other of [before, after]) {
    if (other && (other.width !== width || other.height !== height)) throw new Error(`review: onionSkin: the frames must be the same size, got ${other.width}x${other.height} next to ${width}x${height}`);
  }
  const out = blank(width, height);
  const ghost = (picture: Picture | null, tint: Rgb): void => {
    if (!picture) return;
    for (let i = 0; i < out.data.length; i += 4) over(out.data, i, tint[0], tint[1], tint[2], div255(picture.data[i + 3] * GHOST_ALPHA));
  };
  ghost(before, tints.before);
  ghost(after, tints.after);
  for (let i = 0; i < out.data.length; i += 4) over(out.data, i, current.data[i], current.data[i + 1], current.data[i + 2], current.data[i + 3]);
  return out;
}
