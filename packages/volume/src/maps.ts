/**
 * @diorama/volume - Maps
 *
 * The two other passes a volume drawing can be rendered in (VOL-02, D-13), derived from the geometry the engine already knows, never drawn by the
 * agent: the `normal` pass writes, in each pixel, the unit normal of the surface the viewer sees there, and the `id` pass writes each part of
 * a `Stage` as one flat color. Both go through the same pieces as the color render, in the same order, so depth and occlusion match.
 *
 * They are drawn in software, in the pixels of the canvas and not with the canvas's path fills: a path fill antialiases, and a map must not blend two
 * normals (a blend of a face turned left and a face turned right is a normal that no surface has) nor two ids. Every pixel is the center-sample
 * of the shape that covers it, so an edge is hard and a normal is always one of the surface's. The picture's own soft edge is handled
 * where the map is finished (`finishNormalMap`), which takes the color picture's alpha as the mask.
 *
 * Normals are in camera space: x to the right of the screen, y up the screen (`convention: 'y-up'`, OpenGL's) or down it (`'y-down'`), z towards the viewer. They
 * are the faces' own normals, the same `Face.normal` the color render shades with against the lock's light, rotated into the camera's frame, so the map and
 * the shading agree by construction. Stored as `(n * 0.5 + 0.5) * 255`.
 */

import type { RenderPass } from '@diorama/core';
import type { NormalConvention } from '@diorama/core/measure';
import type { Point, Shape } from '@diorama/draw';
import type { Camera } from './camera.js';
import { cross3, dot3, len3, norm3, sub3, vec3, type Vec3 } from './vec3.js';

export type { RenderPass, NormalConvention };

/** A pass that is not the color render, as one piece of a stage is asked to draw it. */
export type MapPass =
  | { kind: 'normal'; convention: NormalConvention }
  | { kind: 'id'; /** The 0-based index of the part (a call of `add` or `custom`), in the order they were added to the stage. */ part: number };

/** The bytes of a pixel where nothing is drawn: `(0, 0, 1)` encoded, the normal that faces the viewer. */
export const NEUTRAL_NORMAL: readonly [number, number, number] = [128, 128, 255];

/** The least `z` a stored normal has: 8-bit rounding must never take a surface the viewer sees to `z <= 0`. */
const MIN_Z = 0.05;

/**
 * A world normal in camera space: x to the right of the screen, y up the screen, z towards the viewer. The basis is the camera's own, built from its view
 * direction: right `(1, 0, 0)`, up `right x view`, z `view`.
 */
export function cameraNormal(cam: Camera, n: Vec3): Vec3 {
  const view = cam.viewDir;
  const up = cross3(vec3(1, 0, 0), view);
  return norm3(vec3(n.x, dot3(n, up), dot3(n, view)));
}

/**
 * The three bytes of a camera-space normal, `(n * 0.5 + 0.5) * 255`. A normal that is edge-on or turned away is lifted to `z = 0.05` with its length kept (a
 * surface the viewer sees faces the viewer, and the lift keeps 8-bit rounding from taking it behind the surface); one that points straight away is the neutral normal).
 */
export function encodeNormal(n: Vec3, convention: NormalConvention = 'y-up'): [number, number, number] {
  let { x, y, z } = norm3(n);
  if (len3(vec3(x, y, z)) === 0) return [NEUTRAL_NORMAL[0], NEUTRAL_NORMAL[1], NEUTRAL_NORMAL[2]];
  if (z < MIN_Z) {
    const flat = Math.hypot(x, y);
    // Straight away from the viewer there is no side to lean to: it faces the viewer.
    if (flat <= 1e-9) return [NEUTRAL_NORMAL[0], NEUTRAL_NORMAL[1], NEUTRAL_NORMAL[2]];
    const k = Math.sqrt(1 - MIN_Z * MIN_Z) / flat;
    x *= k;
    y *= k;
    z = MIN_Z;
  }
  if (convention === 'y-down') y = -y;
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
  return [byte(x), byte(y), byte(z)];
}

const ID_LEVELS = 16;
const ID_COUNT = ID_LEVELS ** 3 - 1;
/** A step through the table that is coprime with its size, so consecutive ids land far apart in color. */
const ID_STRIDE = 1021;
/** Where the walk through the table starts: part 0 is a light color, not the near-black the table begins with. */
const ID_START = 2651;

/** The most parts one stage can give an id color: every color of a table of 16 levels per channel, black left out (it is the background). */
export const MAX_ID_PARTS = ID_COUNT;

/**
 * The flat color of part `k` in the id pass: a fixed table of sRGB colors (16 levels per channel, black left out, taken with a stride that puts consecutive
 * parts far apart), the same for every project. Throws past `MAX_ID_PARTS`.
 */
export function idColorOf(k: number): [number, number, number] {
  if (!Number.isInteger(k) || k < 0) throw new Error(`maps: part ${k} has no id color (a part is a whole number from 0)`);
  if (k >= ID_COUNT) throw new Error(`maps: part ${k} has no id color: a stage gives ${ID_COUNT} parts at most`);
  const index = ((k * ID_STRIDE + ID_START) % ID_COUNT) + 1;
  const step = 255 / (ID_LEVELS - 1);
  return [Math.floor(index / (ID_LEVELS * ID_LEVELS)) * step, (Math.floor(index / ID_LEVELS) % ID_LEVELS) * step, (index % ID_LEVELS) * step];
}

/** The part an id color belongs to, or -1 for a color that is none (the background, or a blend). The inverse of `idColorOf`. */
export function partOfIdColor(r: number, g: number, b: number): number {
  const step = 255 / (ID_LEVELS - 1);
  const [lr, lg, lb] = [r, g, b].map(v => v / step);
  if (![lr, lg, lb].every(v => Number.isInteger(v)) || lr + lg + lb === 0) return -1;
  const index = lr * ID_LEVELS * ID_LEVELS + lg * ID_LEVELS + lb;
  // index - 1 = (k * STRIDE + START) mod COUNT: solved with the modular inverse of the stride.
  return ((((index - 1 - ID_START) % ID_COUNT) + ID_COUNT) * STRIDE_INVERSE) % ID_COUNT;
}

/** The inverse of `ID_STRIDE` modulo `ID_COUNT` (extended Euclid), computed once. */
const STRIDE_INVERSE = (() => {
  let [a, b, x0, x1] = [ID_STRIDE, ID_COUNT, 1, 0];
  while (b !== 0) {
    const q = Math.floor(a / b);
    [a, b] = [b, a - q * b];
    [x0, x1] = [x1, x0 - q * x1];
  }
  return ((x0 % ID_COUNT) + ID_COUNT) % ID_COUNT;
})();

/**
 * Finishes a normal pass into the map that is written: the pixels outside the color picture's mask (`colorAlpha` of 0, one byte per pixel) become the neutral
 * normal, and every pixel is opaque. A pixel the pass did not draw is already the neutral normal, which is how the ink line around a part reads (flat, facing
 * the viewer). `normal` is the RGBA bytes of the canvas the pass drew; the result is a new array.
 */
export function finishNormalMap(normal: ArrayLike<number>, colorAlpha: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(normal.length);
  for (let i = 0; i < colorAlpha.length; i++) {
    const inside = colorAlpha[i] > 0;
    out[i * 4] = inside ? normal[i * 4] : NEUTRAL_NORMAL[0];
    out[i * 4 + 1] = inside ? normal[i * 4 + 1] : NEUTRAL_NORMAL[1];
    out[i * 4 + 2] = inside ? normal[i * 4 + 2] : NEUTRAL_NORMAL[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** One corner of a mesh triangle: where it is on the screen (logical pixels), how far towards the camera, and its normal in camera space. */
export interface MeshVertex {
  p: Point;
  depth: number;
  n: Vec3;
}

/** A triangle of a mesh. */
export type MeshTriangle = [MeshVertex, MeshVertex, MeshVertex];

/**
 * The triangles of a round surface made of rings (the cross-sections of a loft, the rings round a tube), with a smooth normal at every vertex from the
 * ring's tangent and the way the rings run. `rings` all have the same number of points; the normals point out of the surface, whichever way the points wind.
 */
export function loftMesh(cam: Camera, rings: Vec3[][]): MeshTriangle[] {
  const rows = rings.length;
  const m = rings[0]?.length ?? 0;
  if (rows < 2 || m < 3) return [];
  const centerOf = (ring: Vec3[]) => {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const p of ring) {
      x += p.x;
      y += p.y;
      z += p.z;
    }
    return vec3(x / ring.length, y / ring.length, z / ring.length);
  };
  /** How far a ring's points are from its center. */
  const spread = (ring: Vec3[]) => {
    const c = centerOf(ring);
    return Math.max(...ring.map(p => len3(sub3(p, c))));
  };
  /** Whether ring `k` is the first or the last of the surface and so small, next to the ring beside it, that it is a point. */
  const tip = (k: number) => (k === 0 || k === rows - 1) && spread(rings[k]) <= 0.02 * spread(rings[k === 0 ? 1 : rows - 2]);
  const raw = (k: number, i: number): Vec3 => {
    const around = sub3(rings[k][(i + 1) % m], rings[k][(i + m - 1) % m]);
    const along = sub3(rings[Math.min(rows - 1, k + 1)][i], rings[Math.max(0, k - 1)][i]);
    return cross3(around, along);
  };
  // One sign for the whole surface: out is away from each ring's own center, and every point of every ring votes. One point cannot decide it: on a bent tube the
  // points on the inside of the elbow have a tangent along the surface that runs backwards, and a ring in the middle of the bend voted the whole surface inside out.
  let vote = 0;
  rings.forEach((ring, k) => {
    const c = centerOf(ring);
    ring.forEach((point, i) => {
      const n = norm3(raw(k, i));
      const out = norm3(sub3(point, c));
      vote += dot3(n, out);
    });
  });
  const sign = vote < 0 ? -1 : 1;
  const vertices = rings.map((ring, k) => {
    const c = centerOf(ring);
    return ring.map((point, i) => {
      let n = norm3(raw(k, i));
      if (tip(k) || len3(n) === 0) {
        // The tip of a surface (the pole of an ellipsoid, the end of a cone) is a ring so small it is a point: the tangent round it is noise, and taken from the one
        // ring next to it the normal leans out along each point's own azimuth, which fans the map out of the pole as a pinch. The normal at a tip is the way the surface
        // runs out of it: away from the ring next to it. (A ring with no tangent at all would otherwise be a zero normal, interpolated into every triangle round it.)
        const next = k === 0 ? 1 : k === rows - 1 ? rows - 2 : -1;
        const away = next < 0 ? vec3(0, 0, 0) : sub3(c, centerOf(rings[next]));
        n = len3(away) > 1e-9 ? norm3(away) : norm3(sub3(point, c));
      } else {
        if (sign < 0) n = vec3(-n.x, -n.y, -n.z);
        // A surface of rings never turns its normal against the way out of its ring: where it does (the inside of a tight bend, where the neighbouring rings
        // cross and the tangent along the tube runs backwards) the normal is the wrong way round, so it is turned back. A normal square to the way out is left.
        const out = sub3(point, c);
        if (len3(out) > 1e-9 && dot3(n, norm3(out)) < -0.3) n = vec3(-n.x, -n.y, -n.z);
      }
      return { p: cam.project(point), depth: cam.depth(point), n: cameraNormal(cam, n) } satisfies MeshVertex;
    });
  });
  const triangles: MeshTriangle[] = [];
  for (let k = 0; k < rows - 1; k++) {
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      triangles.push([vertices[k][i], vertices[k][j], vertices[k + 1][j]], [vertices[k][i], vertices[k + 1][j], vertices[k + 1][i]]);
    }
  }
  return triangles;
}

/** A 2D drawing that a `Stage.custom` or a part without a map of its own makes in the color pass: its covered pixels are what the other passes fill. */
export type Drawing = (ctx: CanvasRenderingContext2D) => void;

/**
 * The pixels of the canvas a map pass draws into: read once, drawn into by the pieces of a stage in the order of the color render, written back once.
 * Points are in the canvas's logical pixels, like the color render's; the canvas's current transform (its scale, its cell's offset) puts them on its pixels.
 */
export class MapTarget {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly m: DOMMatrix;
  private depthBuffer?: Float32Array;
  /** The device pixels a map pass may write, `[x0, y0, x1, y1)` (a pixel is in when its centre is), or undefined for the whole canvas. */
  private area?: [number, number, number, number];

  /** Reads the canvas of `ctx`. A normal pass starts from the neutral normal where the canvas is clear, so a map is never transparent. */
  constructor(ctx: CanvasRenderingContext2D, pass: Exclude<RenderPass, 'color'>) {
    this.ctx = ctx;
    this.width = ctx.canvas.width;
    this.height = ctx.canvas.height;
    this.m = ctx.getTransform();
    this.image = ctx.getImageData(0, 0, this.width, this.height);
    this.data = this.image.data;
    if (pass === 'normal') {
      for (let i = 0; i < this.data.length; i += 4) {
        if (this.data[i + 3] === 0) {
          this.data[i] = NEUTRAL_NORMAL[0];
          this.data[i + 1] = NEUTRAL_NORMAL[1];
          this.data[i + 2] = NEUTRAL_NORMAL[2];
          this.data[i + 3] = 255;
        }
      }
    }
  }

  /**
   * Limits what the pass writes to a rectangle of logical pixels, as `ctx.clip()` limits the color render. Hard: a pixel is written when its centre is inside, so
   * the maps of two tiles side by side meet on one pixel boundary and never blend. The canvas's transform must be a scale and a translation.
   */
  clip(rect: readonly [number, number, number, number]): void {
    const a = this.device({ x: rect[0], y: rect[1] });
    const b = this.device({ x: rect[2], y: rect[3] });
    this.area = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
  }

  /** Writes what was drawn back to the canvas. */
  flush(): void {
    this.ctx.putImageData(this.image, 0, 0);
  }

  private device(p: Point): Point {
    return { x: this.m.a * p.x + this.m.c * p.y + this.m.e, y: this.m.b * p.x + this.m.d * p.y + this.m.f };
  }

  private put(x: number, y: number, rgb: readonly [number, number, number]): void {
    const area = this.area;
    if (area && (x + 0.5 < area[0] || x + 0.5 >= area[2] || y + 0.5 < area[1] || y + 0.5 >= area[3])) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = rgb[0];
    this.data[i + 1] = rgb[1];
    this.data[i + 2] = rgb[2];
    this.data[i + 3] = 255;
  }

  /** Fills the rings of a shape (outer rings and holes, even-odd) with one color: a pixel is filled when its center is inside. */
  fillShape(shape: Shape, rgb: readonly [number, number, number]): void {
    const rings: Point[][] = [];
    for (const region of shape.regions) for (const ring of [region.outer, ...region.holes]) if (ring.length >= 3) rings.push(ring);
    this.fillRings(rings, rgb);
  }

  /** Fills a polygon (logical pixels) with one color. */
  fillPolygon(points: Point[], rgb: readonly [number, number, number]): void {
    if (points.length >= 3) this.fillRings([points], rgb);
  }

  private fillRings(rings: Point[][], rgb: readonly [number, number, number]): void {
    const dev = rings.map(ring => ring.map(p => this.device(p)));
    let minY = Infinity;
    let maxY = -Infinity;
    for (const ring of dev) for (const p of ring) {
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const first = Math.max(0, Math.ceil(minY - 0.5));
    const last = Math.min(this.height - 1, Math.ceil(maxY - 0.5) - 1);
    const xs: number[] = [];
    for (let y = first; y <= last; y++) {
      const yc = y + 0.5;
      xs.length = 0;
      for (const ring of dev) {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          if ((a.y <= yc && yc < b.y) || (b.y <= yc && yc < a.y)) xs.push(a.x + ((yc - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(xs[k] - 0.5));
        const to = Math.min(this.width - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
        for (let x = from; x <= to; x++) this.put(x, y, rgb);
      }
    }
  }

  /**
   * Clears the depth the meshes that follow are tested against, inside `bounds` (logical pixels): the triangles of one form, or of the parts of one blob, hide each
   * other by depth, and each form is drawn over what was there before it, in painter's order, like the color render.
   */
  beginDepth(bounds: { x: number; y: number; width: number; height: number }): void {
    this.depthBuffer ??= new Float32Array(this.width * this.height);
    // All four corners: a turned canvas (an icon's spin) makes the box's other two the extremes.
    const corners = [
      this.device({ x: bounds.x, y: bounds.y }),
      this.device({ x: bounds.x + bounds.width, y: bounds.y }),
      this.device({ x: bounds.x, y: bounds.y + bounds.height }),
      this.device({ x: bounds.x + bounds.width, y: bounds.y + bounds.height }),
    ];
    const xs = corners.map(p => p.x);
    const ys = corners.map(p => p.y);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 1);
    const x1 = Math.min(this.width - 1, Math.ceil(Math.max(...xs)) + 1);
    const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 1);
    const y1 = Math.min(this.height - 1, Math.ceil(Math.max(...ys)) + 1);
    for (let y = y0; y <= y1; y++) this.depthBuffer.fill(-Infinity, y * this.width + x0, y * this.width + x1 + 1);
  }

  /** Draws the triangles of a mesh: each pixel takes the normal, interpolated and made unit again, of the triangle nearest the camera (after `beginDepth`). */
  mesh(triangles: MeshTriangle[], convention: NormalConvention): void {
    const depth = (this.depthBuffer ??= new Float32Array(this.width * this.height).fill(-Infinity));
    for (const [v0, v1, v2] of triangles) {
      const p0 = this.device(v0.p);
      const p1 = this.device(v1.p);
      const p2 = this.device(v2.p);
      const area = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(p0.x, p1.x, p2.x)));
      const x1 = Math.min(this.width - 1, Math.ceil(Math.max(p0.x, p1.x, p2.x)));
      const y0 = Math.max(0, Math.floor(Math.min(p0.y, p1.y, p2.y)));
      const y1 = Math.min(this.height - 1, Math.ceil(Math.max(p0.y, p1.y, p2.y)));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const py = y + 0.5;
          const w0 = ((p1.x - px) * (p2.y - py) - (p2.x - px) * (p1.y - py)) / area;
          const w1 = ((p2.x - px) * (p0.y - py) - (p0.x - px) * (p2.y - py)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
          const z = w0 * v0.depth + w1 * v1.depth + w2 * v2.depth;
          const at = y * this.width + x;
          if (z <= depth[at]) continue;
          depth[at] = z;
          const n = vec3(w0 * v0.n.x + w1 * v1.n.x + w2 * v2.n.x, w0 * v0.n.y + w1 * v1.n.y + w2 * v2.n.y, w0 * v0.n.z + w1 * v1.n.z + w2 * v2.n.z);
          this.put(x, y, encodeNormal(n, convention));
        }
      }
    }
  }

  /**
   * Fills with one color every pixel a 2D drawing covers, for a piece that has no geometry to derive a map from (a flame, a glow, a smear drawn with
   * `@diorama/draw`): in the normal pass it is flat and faces the viewer, in the id pass it is its part's color. The id pass takes the pixels it covers at
   * alpha 128 or more. The normal pass takes only the pixels it covers fully (alpha 255): a soft, translucent drawing (a contact shadow, a halo of light) lies over
   * a surface and does not hide it, so it must not erase the normals of what it is drawn over, and where nothing is drawn the map is already neutral.
   */
  fillDrawing(draw: Drawing, rgb: readonly [number, number, number], minAlpha = 128): void {
    const scratch = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(this.width, this.height) : this.ctx.canvas.ownerDocument.createElement('canvas');
    scratch.width = this.width;
    scratch.height = this.height;
    const sctx = scratch.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!sctx) throw new Error('maps: could not get a drawing context to find the pixels of a 2D piece');
    sctx.setTransform(this.m);
    draw(sctx as CanvasRenderingContext2D);
    const covered = sctx.getImageData(0, 0, this.width, this.height).data;
    for (let i = 0; i < this.width * this.height; i++) if (covered[i * 4 + 3] >= minAlpha) this.put(i % this.width, Math.floor(i / this.width), rgb);
  }
}
