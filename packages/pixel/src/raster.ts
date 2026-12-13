/**
 * Vector silhouettes by scanline (PIX-02, D-09 path 3): `fillContours` turns closed outlines (lists of points, as a shape's
 * `toPoints()` gives them) into pixels with no browser and no antialiasing. A pixel is filled if and only if its centre is inside
 * the outlines under a fill rule, and the spans of a row are half-open (`[left, right)`), so two shapes that share an edge neither
 * overlap nor leave a seam, and a row's pixels never depend on how the edge is rounded.
 *
 * Only `+ - * /`, `Math.ceil` and comparisons are used on doubles, so the result is the same on every CPU. This package does not
 * import `@diorama/draw`: the project's code turns a shape into contours and hands them over.
 */

import type { IndexedBuffer } from './buffer.js';

/** A point of a contour, in pixels: the top left of the buffer is (0, 0), a pixel's centre is at `+ 0.5`. */
export interface ContourPoint {
  x: number;
  y: number;
}

/** A closed outline: the last point joins the first. Fewer than 3 points enclose nothing and are skipped. */
export type Contour = ReadonlyArray<ContourPoint>;

/** How a point is told inside from outside: `nonzero` counts windings (a ring needs a hole of opposite winding), `evenodd` counts crossings. */
export type FillRule = 'nonzero' | 'evenodd';

/** The most points all contours of one call may hold: more is a loop that names points without end. */
export const MAX_CONTOUR_POINTS = 100_000;

interface Crossing {
  x: number;
  /** +1 for an edge that goes down the screen, -1 for one that goes up. */
  winding: number;
}

/**
 * Fills the inside of the contours with a palette index. A contour with fewer than 3 points draws nothing; a point that is not a
 * finite number is an Error that says which. Spans are clipped to the buffer, so the work is bounded by its rows times the crossings.
 * Where two calls draw the same pixel, the later one wins, as with every drawing call.
 */
export function fillContours(buffer: IndexedBuffer, contours: ReadonlyArray<Contour>, rule: FillRule, index: number): void {
  if (rule !== 'nonzero' && rule !== 'evenodd') throw new Error(`pixel: fillContours: the fill rule is 'nonzero' or 'evenodd', got ${String(rule)}`);
  if (!Number.isInteger(index) || index < 1 || index > 255) throw new Error(`pixel: fillContours: a palette index is a whole number from 1 to 255, got ${String(index)}`);
  if (!Array.isArray(contours)) throw new Error('pixel: fillContours: contours is a list of lists of { x, y } points, for example shape.regions.map((region) => region.outer)');

  let points = 0;
  for (const [c, contour] of contours.entries()) {
    if (!Array.isArray(contour)) throw new Error(`pixel: fillContours: contour ${c} is not a list of { x, y } points`);
    points += contour.length;
    if (points > MAX_CONTOUR_POINTS) throw new Error(`pixel: fillContours: more than ${MAX_CONTOUR_POINTS} points: a silhouette this fine is not pixel art, simplify the shape first`);
    for (const [p, point] of contour.entries()) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        throw new Error(`pixel: fillContours: point ${p} of contour ${c} is (${String(point?.x)}, ${String(point?.y)}): a point is a pair of finite numbers`);
      }
    }
  }

  const rows: Crossing[][] = Array.from({ length: buffer.height }, () => []);
  for (const contour of contours) {
    const n = contour.length;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const a = contour[i];
      const b = contour[(i + 1) % n];
      if (a.y === b.y) continue;
      // A row's sample line is y + 0.5. The edge crosses it when exactly one end is at or above it, so an edge's top is in and its bottom is out.
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      const first = Math.max(0, Math.ceil(top - 0.5));
      const last = Math.min(buffer.height - 1, Math.ceil(bottom - 0.5) - 1);
      const winding = b.y > a.y ? 1 : -1;
      for (let y = first; y <= last; y++) {
        const at = y + 0.5;
        rows[y].push({ x: a.x + ((at - a.y) * (b.x - a.x)) / (b.y - a.y), winding });
      }
    }
  }

  for (let y = 0; y < buffer.height; y++) {
    const crossings = rows[y];
    if (crossings.length < 2) continue;
    crossings.sort((p, q) => p.x - q.x);
    let wound = 0;
    for (let i = 0; i < crossings.length - 1; i++) {
      wound += rule === 'nonzero' ? crossings[i].winding : 1;
      const inside = rule === 'nonzero' ? wound !== 0 : wound % 2 === 1;
      if (!inside) continue;
      // The pixels whose centre lies in [left, right): from ceil(left - 0.5) up to, not including, ceil(right - 0.5).
      const from = Math.max(0, Math.ceil(crossings[i].x - 0.5));
      const to = Math.min(buffer.width, Math.ceil(crossings[i + 1].x - 0.5));
      if (to > from) buffer.data.fill(index, y * buffer.width + from, y * buffer.width + to);
    }
  }
}
