/**
 * The review images (CHK-08, D-26): the pictures an agent and its user LOOK AT to judge what no exact check can judge, and never a verdict. Each
 * one answers one question of a judgment rule: does the value read (gray), does the shape read (silhouette), is it right when mirrored (flipped),
 * does it read at the size it is shown (one to one), does it belong with its set (side by side), does the motion read (filmstrip) and is its spacing
 * even (onion skin).
 *
 * A picture is an indexed buffer and its colors: index 0 is clear and index `i` is `colors[i - 1]`, the way `Palette.rgb` and the indexed PNG encoder
 * count. Every function is pure and made of whole numbers, returns a NEW picture and touches no input, so the same picture gives the same bytes
 * twice: the gray image uses integer luma weights (299, 587 and 114 per mille) and no float color math. Pictures drawn from different sheets may have
 * different colors; `unify` puts them on one list before they are laid next to each other, keeping the first picture's indices as they are.
 */

import { IndexedBuffer, MAX_BUFFER_SIDE } from '../buffer.js';
import { flipH, scaleInt } from '../transform.js';

/** Red, green and blue, whole numbers from 0 to 255. */
export type Rgb = readonly [number, number, number];

/** An indexed picture: `buffer` holds indices, 0 is clear and `colors[i - 1]` is the color of index `i`. */
export interface Picture {
  readonly buffer: IndexedBuffer;
  readonly colors: readonly Rgb[];
}

/** The seven review images, in the order the command writes them. The rule schema lists the same names (`@diorama/schema`, `REVIEW_KINDS`). */
export const REVIEW_KINDS = ['gray', 'silhouette', 'flipped', 'one-to-one', 'side-by-side', 'filmstrip', 'onion-skin'] as const;

/** One review image. */
export type ReviewKind = (typeof REVIEW_KINDS)[number];

/** The most colors a picture holds: index 0 is clear and indices are one byte. */
const MAX_COLORS = 255;

const sameRgb = (a: Rgb, b: Rgb): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

function whole(call: string, argument: string, value: number, least: number): number {
  if (!Number.isInteger(value) || value < least) throw new Error(`pixel: ${call}: ${argument} must be a whole number of ${least} or more, got ${String(value)}`);
  return value;
}

/** A picture of a buffer and its colors; an index with no color, or a color that is not three bytes, is an Error that says which. */
export function pictureOf(buffer: IndexedBuffer, colors: readonly Rgb[]): Picture {
  if (colors.length > MAX_COLORS) throw new Error(`pixel: a picture holds at most ${MAX_COLORS} colors besides the clear one, got ${colors.length}`);
  for (const [i, color] of colors.entries()) {
    if (color.length !== 3 || color.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) throw new Error(`pixel: color ${i + 1} of a picture is not a red, green and blue of whole numbers from 0 to 255`);
  }
  for (let i = 0; i < buffer.data.length; i++) {
    if (buffer.data[i] > colors.length) throw new Error(`pixel: the pixel at (${i % buffer.width}, ${Math.floor(i / buffer.width)}) uses index ${buffer.data[i]}, past the ${colors.length} colors of its picture`);
  }
  return { buffer, colors: colors.map((color): Rgb => [color[0], color[1], color[2]]) };
}

/** How light a color is, a whole number from 0 to 255: weights of 299, 587 and 114 per mille, rounded half up, with no float color math. */
export function lumaOf(color: Rgb): number {
  return Math.trunc((299 * color[0] + 587 * color[1] + 114 * color[2] + 500) / 1000);
}

/** The darkest and the lightest of some colors by `lumaOf`, the first of equals winning: the two tokens the silhouette and the onion skin are drawn with. */
export function extremes(colors: readonly Rgb[]): { dark: Rgb; light: Rgb } {
  if (colors.length === 0) throw new Error('pixel: extremes: there is no color to choose the darkest and the lightest from');
  let dark = colors[0];
  let light = colors[0];
  for (const color of colors) {
    if (lumaOf(color) < lumaOf(dark)) dark = color;
    if (lumaOf(color) > lumaOf(light)) light = color;
  }
  return { dark, light };
}

/** The gray of the middle between the darkest and the lightest of some colors: the flat background the review images sit on. */
export function middleGray(colors: readonly Rgb[]): Rgb {
  const { dark, light } = extremes(colors);
  const value = (lumaOf(dark) + lumaOf(light)) >> 1;
  return [value, value, value];
}

/** The same picture with every color replaced by its gray (`lumaOf`): the value test. The indices do not change, so two tokens of one value become one look. */
export function gray(picture: Picture): Picture {
  return { buffer: picture.buffer, colors: picture.colors.map((color): Rgb => { const v = lumaOf(color); return [v, v, v]; }) };
}

/** Every drawn pixel in one color, `ink`: the shape alone. */
export function silhouette(picture: Picture, ink: Rgb): Picture {
  const out = new IndexedBuffer(picture.buffer.width, picture.buffer.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = picture.buffer.data[i] === 0 ? 0 : 1;
  return pictureOf(out, [ink]);
}

/** The picture mirrored left to right. */
export function flipped(picture: Picture): Picture {
  return { buffer: flipH(picture.buffer), colors: picture.colors };
}

/** The picture exactly as it is, in a new buffer: the look at its own size, one art pixel for one pixel of the image, with no enlargement. */
export function oneToOne(picture: Picture): Picture {
  const out = new IndexedBuffer(picture.buffer.width, picture.buffer.height);
  out.data.set(picture.buffer.data);
  return { buffer: out, colors: picture.colors };
}

/** The picture with every pixel `factor` times as big (a whole number from 1): the same art, easier to see. */
export function enlarged(picture: Picture, factor: number): Picture {
  return { buffer: scaleInt(picture.buffer, factor), colors: picture.colors };
}

/** The part of the picture inside the box `[x, x + w)` by `[y, y + h)`. */
export function cropPicture(picture: Picture, x: number, y: number, w: number, h: number): Picture {
  for (const [name, value] of [['x', x], ['y', y], ['w', w], ['h', h]] as const) whole('cropPicture', name, value, name === 'w' || name === 'h' ? 1 : 0);
  if (x + w > picture.buffer.width || y + h > picture.buffer.height) throw new Error(`pixel: cropPicture: the box ${w}x${h} at (${x}, ${y}) does not lie inside the ${picture.buffer.width}x${picture.buffer.height} picture`);
  const out = new IndexedBuffer(w, h);
  for (let row = 0; row < h; row++) out.data.set(picture.buffer.data.subarray((y + row) * picture.buffer.width + x, (y + row) * picture.buffer.width + x + w), row * w);
  return { buffer: out, colors: picture.colors };
}

/** The picture with each block of `factor` by `factor` pixels replaced by its first pixel: the inverse of an enlargement. The size must be a multiple of `factor`. */
export function shrunk(picture: Picture, factor: number): Picture {
  whole('shrunk', 'factor', factor, 1);
  const { width, height } = picture.buffer;
  if (width % factor !== 0 || height % factor !== 0) throw new Error(`pixel: shrunk: a ${width}x${height} picture is not a whole number of blocks of ${factor}`);
  const out = new IndexedBuffer(width / factor, height / factor);
  for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) out.data[y * out.width + x] = picture.buffer.data[y * factor * width + x * factor];
  return { buffer: out, colors: picture.colors };
}

/**
 * The pictures on one list of colors, so they can share a canvas. The first picture's indices stay as they are; a color of a later one that the list does
 * not have yet is added after them, in the order it is first met. More than 255 colors in all is an Error.
 */
export function unify(pictures: readonly Picture[]): Picture[] {
  const colors: Rgb[] = [];
  const remaps = pictures.map((picture) => {
    const map = new Uint8Array(picture.colors.length + 1);
    for (const [i, color] of picture.colors.entries()) {
      let at = colors.findIndex((known) => sameRgb(known, color));
      if (at < 0) {
        colors.push(color);
        at = colors.length - 1;
      }
      map[i + 1] = at + 1;
    }
    return map;
  });
  if (colors.length > MAX_COLORS) throw new Error(`pixel: unify: the pictures hold ${colors.length} different colors together, and a picture holds at most ${MAX_COLORS}`);
  return pictures.map((picture, k) => {
    const out = new IndexedBuffer(picture.buffer.width, picture.buffer.height);
    for (let i = 0; i < out.data.length; i++) out.data[i] = remaps[k][picture.buffer.data[i]];
    return { buffer: out, colors };
  });
}

/** Pictures laid in one row, `gap` clear pixels apart, their bottoms on one line (what stands on the ground stands on the same ground). */
export function layRow(pictures: readonly Picture[], gap: number): Picture {
  if (pictures.length === 0) throw new Error('pixel: layRow: there is no picture to lay out');
  whole('layRow', 'gap', gap, 0);
  const shared = unify(pictures);
  const width = shared.reduce((sum, picture) => sum + picture.buffer.width, 0) + gap * (shared.length - 1);
  const height = Math.max(...shared.map((picture) => picture.buffer.height));
  if (width > MAX_BUFFER_SIDE) throw new Error(`pixel: layRow: ${shared.length} pictures laid in a row are ${width} pixels wide, past ${MAX_BUFFER_SIDE}`);
  const out = new IndexedBuffer(width, height);
  let x = 0;
  for (const picture of shared) {
    const top = height - picture.buffer.height;
    for (let y = 0; y < picture.buffer.height; y++) out.data.set(picture.buffer.data.subarray(y * picture.buffer.width, (y + 1) * picture.buffer.width), (top + y) * width + x);
    x += picture.buffer.width + gap;
  }
  return { buffer: out, colors: shared[0].colors };
}

/** Pictures laid in one column, `gap` clear pixels apart, their left edges on one line. */
export function layColumn(pictures: readonly Picture[], gap: number): Picture {
  if (pictures.length === 0) throw new Error('pixel: layColumn: there is no picture to lay out');
  whole('layColumn', 'gap', gap, 0);
  const shared = unify(pictures);
  const width = Math.max(...shared.map((picture) => picture.buffer.width));
  const height = shared.reduce((sum, picture) => sum + picture.buffer.height, 0) + gap * (shared.length - 1);
  if (height > MAX_BUFFER_SIDE) throw new Error(`pixel: layColumn: ${shared.length} pictures laid in a column are ${height} pixels high, past ${MAX_BUFFER_SIDE}`);
  const out = new IndexedBuffer(width, height);
  let y = 0;
  for (const picture of shared) {
    for (let r = 0; r < picture.buffer.height; r++) out.data.set(picture.buffer.data.subarray(r * picture.buffer.width, (r + 1) * picture.buffer.width), (y + r) * width);
    y += picture.buffer.height + gap;
  }
  return { buffer: out, colors: shared[0].colors };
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
 * `tints.after` color, then `current` in its own colors on top. Where the three overlap the motion is slow, where the ghosts part it is fast; an even
 * step reads as ghosts of one distance on both sides. Either neighbour may be absent (the first frame of a clip that does not loop has no `before`).
 * The three must be the same size.
 */
export function onionSkin(before: Picture | null, current: Picture, after: Picture | null, tints: { before: Rgb; after: Rgb }): Picture {
  const { width, height } = current.buffer;
  for (const other of [before, after]) {
    if (other && (other.buffer.width !== width || other.buffer.height !== height)) throw new Error(`pixel: onionSkin: the frames must be the same size, got ${other.buffer.width}x${other.buffer.height} next to ${width}x${height}`);
  }
  const [shared] = unify([current, pictureOf(new IndexedBuffer(1, 1), [tints.before, tints.after])]);
  const colors = [...shared.colors];
  const at = (color: Rgb): number => colors.findIndex((known) => sameRgb(known, color)) + 1;
  const [beforeIndex, afterIndex] = [at(tints.before), at(tints.after)];
  const out = new IndexedBuffer(width, height);
  const paint = (picture: Picture | null, index: number): void => {
    if (!picture) return;
    for (let i = 0; i < out.data.length; i++) if (picture.buffer.data[i] !== 0) out.data[i] = index;
  };
  paint(before, beforeIndex);
  paint(after, afterIndex);
  for (let i = 0; i < out.data.length; i++) if (shared.buffer.data[i] !== 0) out.data[i] = shared.buffer.data[i];
  return pictureOf(out, colors);
}

/** The picture with its clear pixels filled with `color`: every review image is shown on one flat ground, so nothing depends on the viewer's own background. */
export function onBackground(picture: Picture, color: Rgb): Picture {
  const known = picture.colors.findIndex((candidate) => sameRgb(candidate, color));
  const colors = known >= 0 ? [...picture.colors] : [...picture.colors, color];
  const index = (known >= 0 ? known : colors.length - 1) + 1;
  const out = new IndexedBuffer(picture.buffer.width, picture.buffer.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = picture.buffer.data[i] === 0 ? index : picture.buffer.data[i];
  return pictureOf(out, colors);
}
