/**
 * @diorama/rig - Pixel parts (PIX-04, D-15, D-16, D-18)
 *
 * A pixel character is built from parts, and a part is not rotated: it is drawn once for each angle its bone can take on the screen,
 * and the sprite of the angle nearest to the bone's is moved, whole, to the joint. Angles are whole step indices (`angle = index x
 * step`), so two angles are equal when two integers are, never when two floats are. A sprite is an ASCII matrix and a legend of tokens,
 * kept as data: the pixels are made against the palette of the sheet being drawn, so the lock tokens a part uses are read through the
 * sheet's recorder (LOCK-03) and a part has no color of its own.
 */

import { IndexedBuffer, createDrawing, type Palette } from '@diorama/pixel';
import type { PixelPoint } from './projection.js';

/** The angle steps a part may be drawn at: 8 or 16 angles around the circle. */
export type AngleStep = 45 | 22.5;

/** One drawn angle of a part: the rows of an ASCII matrix, the token each character stands for, and the pixel of the matrix that sits on the joint. */
export interface PartSprite {
  /** The rows of the matrix, all the same length. `.` is clear. */
  rows: readonly string[];
  /** Each legend key is one printable ASCII character other than a space; its value is a token of the style lock. */
  legend: Readonly<Record<string, string>>;
  /** The column and row of the matrix that is placed on the joint, in whole pixels from its top left corner. */
  anchor: PixelPoint;
}

/** A part of a character, drawn for the angles of its bone. */
export interface PixelPart {
  /** The gear slot the part stands for (`head`, `chest`, `pelvis`, `upperArm`, `forearm`, `hand`, `thigh`, `shin`, `foot`, ...): what an outfit would replace. */
  slot: string;
  /** The angle between two drawn angles: 45 (8 angles) or 22.5 (16 angles). */
  step: AngleStep;
  /** The drawn angles, by whole step index: index 0 points right on the screen, and the indices go clockwise (2 points down for step 45). */
  sprites: Readonly<Record<number, PartSprite>>;
  /** Whether the part may stand in, flipped, for its mirror image in the opposite facing: false for a part that holds something in one hand. */
  mirrorOk: boolean;
}

/** The bone a part follows and the joint it sits on, as joint names of the pose. */
export interface PartBone {
  /** The joint the bone starts at. */
  from: string;
  /** The joint the bone ends at; the screen angle of the part is the direction from `from` to `to`. */
  to: string;
  /** The joint the sprite's anchor is put on: `from` (default) or `to`. */
  at?: 'from' | 'to';
}

/** How many angles a step makes around the circle. */
export function angleCount(step: AngleStep): number {
  return Math.round(360 / step);
}

/**
 * The step index nearest to a screen angle in degrees, a whole number from 0 up to the angle count (D-16): 22.4 and 22.6 with step
 * 45 give 0 and 1. The angle is `atan2(dy, dx)` on the screen, so y grows downward and 90 points down. Exactly halfway rounds up.
 */
export function nearestAngle(angle: number, step: AngleStep): number {
  if (!Number.isFinite(angle)) throw new Error(`pixel character: the angle must be a finite number of degrees, got ${String(angle)}`);
  const count = angleCount(step);
  return (((Math.round(angle / step) % count) + count) % count) || 0;
}

/** The screen angle of a bone in degrees, from 0 up to but not including 360; a bone that projects to one point has no direction and gives 0. */
export function boneAngle(from: PixelPoint, to: PixelPoint): number {
  const degrees = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

/**
 * The drawn angle of a part nearest to a step index, going round the circle either way; two drawn angles equally near give the lower
 * index. An Error names the part when it has no drawn angle (PIX-04).
 */
export function nearestDrawn(part: PixelPart, index: number, name = part.slot): number {
  const drawn = Object.keys(part.sprites).map(Number).sort((a, b) => a - b);
  if (drawn.length === 0) throw new Error(`pixel character: part "${name}" has no drawn angle: draw at least one sprite, for example sprites: { 2: { rows, legend, anchor } }`);
  const count = angleCount(part.step);
  let best = drawn[0];
  let bestGap = Infinity;
  for (const candidate of drawn) {
    const gap = Math.abs(candidate - index);
    const around = Math.min(gap, count - gap);
    if (around < bestGap) {
      best = candidate;
      bestGap = around;
    }
  }
  return best;
}

const PRINTABLE = /^[\x21-\x7e]$/;

/**
 * Checks a part when it is defined (PIX-04 encoding edge): the step is 45 or 22.5, every sprite is keyed by a whole index inside the
 * circle, a legend key is one printable ASCII character other than a space, the rows are a rectangle and the anchor is a whole pixel.
 * An Error names the part and the angle. The tokens are looked up later, against the palette, when the sprite is drawn.
 */
export function validatePart(part: PixelPart, name = part.slot): void {
  if (!part || typeof part !== 'object') throw new Error(`pixel character: part "${name}" is an object { slot, step, sprites, mirrorOk }`);
  if (part.step !== 45 && part.step !== 22.5) throw new Error(`pixel character: part "${name}" has step ${String(part.step)}: the angle step is 45 or 22.5`);
  const count = angleCount(part.step);
  const keys = Object.keys(part.sprites ?? {});
  if (keys.length === 0) throw new Error(`pixel character: part "${name}" has no drawn angle: draw at least one sprite, for example sprites: { 2: { rows, legend, anchor } }`);
  for (const key of keys) {
    const index = Number(key);
    if (!/^(0|[1-9][0-9]*)$/.test(key) || !Number.isInteger(index) || index >= count) {
      throw new Error(`pixel character: part "${name}" has a sprite at "${key}": a drawn angle is a whole step index from 0 to ${count - 1} (the angle is the index times ${part.step})`);
    }
    const sprite = part.sprites[index];
    const where = `part "${name}" angle ${index}`;
    if (!Array.isArray(sprite.rows) || sprite.rows.length === 0 || sprite.rows.some((row) => typeof row !== 'string' || row.length === 0)) throw new Error(`pixel character: ${where}: rows is a list of strings, one for each row of pixels`);
    const width = sprite.rows[0].length;
    sprite.rows.forEach((row, r) => {
      if (row.length !== width) throw new Error(`pixel character: ${where}: row ${r + 1} has ${row.length} characters and row 1 has ${width}: every row has the same length`);
    });
    for (const key of Object.keys(sprite.legend ?? {})) {
      if (!PRINTABLE.test(key)) throw new Error(`pixel character: ${where}: the legend key ${JSON.stringify(key)} is not one printable ASCII character other than a space`);
    }
    if (!sprite.anchor || !Number.isInteger(sprite.anchor.x) || !Number.isInteger(sprite.anchor.y)) throw new Error(`pixel character: ${where}: anchor is { x, y } in whole pixels`);
  }
}

const drawn = new WeakMap<Palette, WeakMap<PartSprite, IndexedBuffer>>();

/** The pixels of a sprite against a palette, made once for each palette: a buffer the size of its matrix. */
export function spriteBuffer(sprite: PartSprite, palette: Palette): IndexedBuffer {
  let byPalette = drawn.get(palette);
  if (!byPalette) drawn.set(palette, (byPalette = new WeakMap()));
  let buffer = byPalette.get(sprite);
  if (!buffer) {
    buffer = new IndexedBuffer(sprite.rows[0].length, sprite.rows.length);
    createDrawing(buffer, palette).drawMatrix(sprite.rows, sprite.legend);
    byPalette.set(sprite, buffer);
  }
  return buffer;
}

/**
 * Puts the sprite of a drawn angle on the cell, its anchor on the joint (D-15): the sprite is only translated, never turned or
 * resampled, and what falls outside the cell is clipped. `index` must be an angle the part draws.
 */
export function placePart(cell: IndexedBuffer, palette: Palette, part: PixelPart, index: number, joint: PixelPoint, name = part.slot): void {
  const sprite = part.sprites[index];
  if (!sprite) throw new Error(`pixel character: part "${name}" has no sprite at angle ${index}: it draws ${Object.keys(part.sprites).join(', ')}`);
  createDrawing(cell, palette).stamp(spriteBuffer(sprite, palette), joint.x - sprite.anchor.x, joint.y - sprite.anchor.y);
}
