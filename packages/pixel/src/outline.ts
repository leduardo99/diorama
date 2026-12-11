/**
 * The outline finishing pass (PX-06, OL-01, OL-02, D-10): the last step of a cell, once its parts are drawn. It puts a one pixel line
 * around the silhouette, driven by the lock's outline rule: `none`, `single` (one token) or `selective` (a ramp step lighter on the
 * side facing the light, darker away from it).
 *
 * The line is made so it has no double (PX-06): the transparent pixels that touch the shape on a side are marked (the four
 * orthogonal neighbours, never the diagonal ones, which would paint every convex corner as an L), and each pixel that only bends the
 * line by one step (an elbow that its two arms could do without) is removed, until no elbow is left. `isDoublePixel` is the one
 * predicate that tells an elbow; the pass uses it and so does the check of the same name, so the two never disagree.
 *
 * A rule is made of palette indices, so this file needs no lock: `ctx.outline()` of a pixel asset reads the lock through the
 * recorded accessors and hands the indices over.
 */

import type { IndexedBuffer } from './buffer.js';
import { lightStep, type LightSource } from './light.js';

/**
 * How many pixels each arm of an elbow runs straight before it is a real corner and not a double. The corner of a rectangle drawn by
 * hand has long arms and is kept; the one-step bends of a staircase have arms of one pixel. 2 is an assumption, calibrated on the fixtures.
 */
export const CORNER_ARM = 2;

/** An outline rule in palette indices: what `outline.mode` and `outline.token` of the lock come to once the tokens are looked up. */
export interface OutlineRule {
  /** `none` draws nothing, `single` colors the line with `color`, `selective` colors it by the side of the light. */
  mode: 'none' | 'single' | 'selective';
  /** The palette index of the line: the one color of `single`, and what `selective` uses for a fill that is in no ramp. */
  color?: number;
  /** The lock's ramps as palette indices, each from dark to light: what `selective` steps along. */
  ramps?: ReadonlyArray<ReadonlyArray<number>>;
}

type Has = (x: number, y: number) => boolean;

/**
 * Whether the pixel is an elbow: a line pixel with exactly two line neighbours among its four orthogonal ones, one horizontal and
 * one vertical. Taking it away leaves its neighbours diagonal to each other, still joined, so it only fattens the line by one step.
 * With `corners` set to `keep` (the default) a real corner is not an elbow: one whose arms both run straight for `CORNER_ARM`
 * pixels, like the corner of a rectangle drawn by hand. `cut` ignores that, which is how the pass rounds the inside corners of a shape.
 */
function elbowAt(has: Has, x: number, y: number, corners: 'keep' | 'cut'): boolean {
  if (!has(x, y)) return false;
  const left = has(x - 1, y);
  const right = has(x + 1, y);
  const up = has(x, y - 1);
  const down = has(x, y + 1);
  if (Number(left) + Number(right) + Number(up) + Number(down) !== 2) return false;
  if (!((left || right) && (up || down))) return false;
  if (corners === 'cut') return true;
  const dx = left ? -1 : 1;
  const dy = up ? -1 : 1;
  let horizontal = 0;
  let vertical = 0;
  while (horizontal < CORNER_ARM && has(x + dx * (horizontal + 1), y)) horizontal++;
  while (vertical < CORNER_ARM && has(x, y + dy * (vertical + 1))) vertical++;
  return !(horizontal >= CORNER_ARM && vertical >= CORNER_ARM);
}

/**
 * Whether the pixel at `(x, y)` is a double (PX-06): an L-shaped elbow of a one pixel line. `isLine` says which palette indices belong to
 * the line, for example `(index) => index === outlineIndex`. A pixel outside the buffer, or one that is not the line, is not a double.
 * A corner whose arms both run straight for `CORNER_ARM` pixels is a real corner, not a double.
 */
export function isDoublePixel(buffer: IndexedBuffer, x: number, y: number, isLine: (index: number) => boolean): boolean {
  return elbowAt((px, py) => buffer.contains(px, py) && isLine(buffer.get(px, py)), x, y, 'keep');
}

/** The fill neighbour order: the first opaque orthogonal neighbour in this order gives a selective line its ramp. */
const SIDES: ReadonlyArray<readonly [number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];

function validated(rule: OutlineRule): void {
  if (!rule || (rule.mode !== 'none' && rule.mode !== 'single' && rule.mode !== 'selective')) throw new Error(`pixel: outline: the mode is none, single or selective, got ${String(rule?.mode)}`);
  if (rule.mode !== 'none' && rule.color !== undefined && (!Number.isInteger(rule.color) || rule.color < 1 || rule.color > 255)) {
    throw new Error(`pixel: outline: the color is a palette index from 1 to 255, got ${String(rule.color)}`);
  }
  if (rule.mode === 'single' && rule.color === undefined) throw new Error('pixel: outline: a single-color outline names its color: set outline.token in the style lock');
}

/**
 * Draws the lock's outline around the silhouette of `buffer`, in place, and returns the buffer. The silhouette is every pixel that is
 * not clear; the line goes on the clear pixels beside it. `none` changes nothing. `selective` needs the light.
 *
 * Selective colors each line pixel from the fill it touches: the fill's step in its ramp, one step lighter where the line faces the
 * light, one step darker where it faces across or away from it. Where that would be the fill's own color (the fill is at the end of
 * its ramp) or the fill is in no ramp, the line takes the `color` of the rule, so it never vanishes into the fill; a fill in no ramp
 * with no `color` is an Error. Mirror a finished cell and run the pass again with the mirrored light, never
 * mirror the line: the lit side would land on the wrong edge.
 */
export function outline(buffer: IndexedBuffer, rule: OutlineRule, light?: LightSource): IndexedBuffer {
  validated(rule);
  if (rule.mode === 'none') return buffer;
  const { width, height } = buffer;
  const opaque = (x: number, y: number) => buffer.get(x, y) !== 0;

  // 1. The line: the clear pixels that touch the silhouette on a side.
  const mask = new Uint8Array(width * height);
  const marked: Has = (x, y) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (opaque(x, y)) continue;
      if (opaque(x - 1, y) || opaque(x + 1, y) || opaque(x, y - 1) || opaque(x, y + 1)) mask[y * width + x] = 1;
    }
  }

  // 2. No doubles: take out the elbows, in reading order, until none is left. Taking one out only lowers its neighbours' counts, so it ends.
  for (let changed = true; changed; ) {
    changed = false;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (mask[y * width + x] === 1 && elbowAt(marked, x, y, 'cut')) {
          mask[y * width + x] = 0;
          changed = true;
        }
      }
    }
  }

  // 3. The colors.
  if (rule.mode === 'single') {
    for (let i = 0; i < mask.length; i++) if (mask[i] === 1) buffer.data[i] = rule.color!;
    return buffer;
  }
  const [lx, ly] = lightStep(light);
  const painted = new Map<number, number>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] !== 1) continue;
      let outwardX = 0;
      let outwardY = 0;
      let fill = 0;
      for (const [dx, dy] of SIDES) {
        const neighbour = buffer.get(x + dx, y + dy);
        if (neighbour === 0) continue;
        outwardX -= dx;
        outwardY -= dy;
        if (fill === 0) fill = neighbour;
      }
      // Facing the light, the line is a step lighter; across it or away from it, a step darker.
      const lit = outwardX * lx + outwardY * ly > 0;
      painted.set(y * width + x, stepped(rule, fill, lit ? 1 : -1));
    }
  }
  for (const [at, index] of painted) buffer.data[at] = index;
  return buffer;
}

/**
 * The index `by` steps along the ramp that holds `fill`. The rule's color for a fill in no ramp, and for a step that would land on the
 * fill itself (the fill is at the end of its ramp, which is where shading by the light puts the edges): a line the color of the fill
 * it touches is not a line. Without a color in the rule the end of the ramp is kept.
 */
function stepped(rule: OutlineRule, fill: number, by: number): number {
  for (const ramp of rule.ramps ?? []) {
    const at = ramp.indexOf(fill);
    if (at === -1) continue;
    const next = ramp[Math.min(ramp.length - 1, Math.max(0, at + by))];
    return next === fill && rule.color !== undefined ? rule.color : next;
  }
  if (rule.color === undefined) throw new Error(`pixel: outline: the fill at palette index ${fill} is in no ramp of the style lock, and a selective outline with no outline.token has no color for it: set outline.token, or put the fill's token in a ramp`);
  return rule.color;
}
