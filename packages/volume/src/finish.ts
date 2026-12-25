/**
 * The painterly finish of a volume's faces (D-36): the stones, tiles, boards and threads of a surface pattern, painted on a face.
 *
 * - **Fixed to the object.** The marks live in the face's own plane (its `FaceChart`, built from the part's frame) and reach the screen through the
 *   face's affine map, so the same face shows the same marks at the same place in every facing and on every frame. Their seed is the finish's own seed and
 *   the face's place in `Solid.faces`, never its place among the faces in sight.
 * - **Steps, not gradients (D-12).** The light picked one step of the ramp for the face. Bodies are painted in that step (a few one step up), the
 *   joints they leave bare one step down, a lip that faces the light one step up and the lip across from it one step down. Every color is a color of the ramp and opaque.
 * - **Inside the silhouette.** All marks of a face are painted under one clip of the face, over pixels that are already covered (`source-atop`), so they change its
 *   colors and never its alpha.
 * - **At the material's scale.** A mark is its world size times the camera's scale. One that would be under a pixel is left out, and a face paints at most
 *   one mark for every 48 px of its area: lips and cracks go first, and a face too small for its bodies stays plain. Both are measured on the face itself,
 *   before the view shortens it, so what is painted never depends on the facing.
 */

import { StrokeStyle, type Point } from '@diorama/draw';
import type { Camera } from './camera.js';
import { cellHash, surfacePattern, type Mark, type PatternOptions } from './patterns.js';
import { add3, cross3, dot3, norm3, scale3, sub3, type Vec3 } from './vec3.js';
import type { Face } from './volume.js';

/**
 * The plane of a face, in the world: `origin` is its corner, `u` and `v` are unit vectors along it, and `u x v` points out of the face, so nothing painted
 * through it is mirrored. A point `[a, b]` of the chart is `origin + a u + b v`.
 */
export interface FaceChart {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  /** The size of what the chart covers: the face, or the whole strip of faces that bend into each other and share the chart. */
  size?: [number, number];
  /** The index in `Solid.faces` of the first face of the strip; the faces of a strip share their marks. Default: the face's own index. */
  strip?: number;
}

/** What a finish paints and how: usually made from a material of the style lock (`materialStyle`). */
export interface SurfaceFinish {
  /** A surface pattern: `blocks`, `cobble`, `shingle`, `planks`, `weave`, `grain`, or one of the project's (`defineSurfacePattern`). */
  pattern: string;
  /** The brush of the lips and the cracks: `clean`, `ribbon`, `chalk`, `bristle`, or one of the project's (`defineBrush`). Bodies are always filled flat. */
  brush: string;
  /** The colors of the material, dark to light (3 to 5). The finish uses no other color. */
  ramp: readonly string[];
  /** The place in `ramp` of the darkest step a face takes; default 0. At 1, a face in shadow still has a darker step for its joints. */
  first?: number;
  /** World units per unit of the pattern: a pattern is drawn in metres, so this is the size of a metre. Default 47 (a character 80 tall). */
  scale?: number;
  /** The width of cracks and grain strokes, px at camera scale 1. Default 0.6. */
  line?: number;
  /** Which stones, tiles or boards: the asset's seed and the part's name. Two parts with the same seed and the same size get the same marks. Default 0. */
  seed?: number | string;
  /**
   * How the pattern lies: its rows run level and its `v` goes down the face, whichever way the solid was extruded; on a level face the rows follow the longer side. `turn` counts quarter turns on from there
   * (1 stands boards up). `'chart'` keeps the pattern to the face's chart (rows along `u`): for a part that tumbles, where "down" changes.
   */
  turn?: number | 'chart';
}

/** The default of `SurfaceFinish.scale`. */
export const FINISH_SCALE = 47;
/** Marks smaller than this on screen are left out. */
const MIN_MARK = 1;
/** One mark for this many px of a face. */
const PX_PER_MARK = 48;
/** How close to the light (as a cosine) a lip turns to be lit; the same the other way for the dark one. */
const LIP_COS = 0.7;

/** Half the hairline `Solid` seals the seam between two faces with, px: the finish covers it too, or it would show as a bright line down a round tower. */
const SEAM = 0.5;

/** How a pattern lies on a face: `at` is its corner, `across` and `down` its unit axes in the world, `size` the area it is fitted to. */
interface Lay {
  at: Vec3;
  across: Vec3;
  down: Vec3;
  size: [number, number];
  strip: number;
}

/** The chart of a face that has none (a solid built from bare faces): `u` along its first edge. */
export function chartOf(face: Face): FaceChart {
  if (face.chart) return face.chart;
  const u = norm3(sub3(face.points[1], face.points[0]));
  return { origin: face.points[0], u, v: cross3(norm3(face.normal), u) };
}

/** The bounds of points in a plane of two unit axes. */
function boundsIn(points: Vec3[], at: Vec3, across: Vec3, down: Vec3): [number, number, number, number] {
  const flat = points.map(p => sub3(p, at));
  const us = flat.map(p => dot3(p, across));
  const vs = flat.map(p => dot3(p, down));
  return [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
}

/**
 * Lays the pattern on the chart: `down` is the way of the chart that goes down most, so rows are level on a wall and a roof alike. On an upright face the rows are
 * fitted to the height of the whole solid, so the courses of a long wall and of its gable meet at the corner.
 */
function layOf(faces: readonly Face[], index: number, turn: SurfaceFinish['turn']): Lay {
  const face = faces[index];
  const chart = chartOf(face);
  const { u, v, origin } = chart;
  const ways = [scale3(v, -1), scale3(u, -1), v, u];
  let way = 0;
  if (turn !== 'chart') {
    ways.forEach((d, k) => {
      if (d.z < ways[way].z - 0.05) way = k;
    });
    // A level face has no way down: its rows run along its longer side, as courses and boards are laid.
    if (Math.abs(ways[way].z) <= 0.05) {
      const [u0, v0, u1, v1] = boundsIn(face.points, origin, u, v);
      way = v1 - v0 > 1.02 * (u1 - u0) ? 1 : 0;
    }
    way = (way + (turn ?? 0)) % 4;
  }
  const down = ways[way];
  const across = cross3(scale3(down, -1), norm3(face.normal));
  // The box the pattern is fitted to: the chart's own, or the face's bounds.
  const [w, h] = chart.size ?? [0, 0];
  const corners = chart.size
    ? [origin, add3(origin, scale3(u, w)), add3(origin, scale3(v, h)), add3(add3(origin, scale3(u, w)), scale3(v, h))]
    : face.points;
  let [u0, v0, u1, v1] = boundsIn(corners, origin, across, down);
  if (turn === undefined && down.z < -0.999) [, v0, , v1] = boundsIn(faces.flatMap(f => f.points), origin, across, down);
  return { at: add3(origin, add3(scale3(across, u0), scale3(down, v0))), across, down, size: [u1 - u0, v1 - v0], strip: chart.strip ?? index };
}

const area = (points: ReadonlyArray<readonly [number, number]>): number => {
  let a = 0;
  points.forEach(([x, y], k) => {
    const [p, q] = points[(k + 1) % points.length];
    a += x * q - p * y;
  });
  return Math.abs(a) / 2;
};

/** The size of a mark that a pixel is held against: how thick a body is, how long a lip or a line is. */
function sizeOf(m: Mark): number {
  let longest = 0;
  m.points.forEach(([x, y], k) => {
    for (const [p, q] of m.points.slice(k + 1)) longest = Math.max(longest, Math.hypot(p - x, q - y));
  });
  return m.shape === 'poly' && m.role === 'body' ? area(m.points) / (longest || 1) : longest;
}

/** Whether a mark lies wholly outside one side of the face (`outline` in the pattern's plane). Only a convex face is tested, so a mark is never lost. */
function outside(m: Mark, outline: Array<[number, number]>): boolean {
  let sign = 0;
  const sides = outline.map((p, k) => {
    const q = outline[(k + 1) % outline.length];
    const r = outline[(k + 2) % outline.length];
    const turn = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
    if (Math.abs(turn) > 1e-6) sign = sign === 0 || sign === Math.sign(turn) ? Math.sign(turn) : NaN;
    return [p, q] as const;
  });
  if (!sign) return false;
  return sides.some(([p, q]) => m.points.every(([u, v]) => ((q[0] - p[0]) * (v - p[1]) - (q[1] - p[1]) * (u - p[0])) * sign <= 1e-9));
}

/** The marks of the faces drawn last: a face shows the same marks in every facing and on every frame, so they are made once. */
const made = new Map<string, Mark[]>();
const MADE_KEPT = 256;

/**
 * The marks of a pattern on a tile (`box`: its width and height, then the region of it to cover). The numbers are rounded by the caller, so the last bits of a turned
 * frame never move a mark, and the result depends on the arguments alone, whether it was kept or not.
 */
function patternMarks(name: string, seed: number, rows: number | string, box: number[]): Mark[] {
  const key = JSON.stringify([name, seed, rows, box]);
  const kept = made.get(key);
  if (kept) return kept;
  const [w, h, u0, v0, u1, v1] = box;
  const options: PatternOptions = { tile: [w, h], rows };
  const marks = surfacePattern(name)(seed, options, { u0, v0, u1, v1 });
  if (made.size >= MADE_KEPT) made.clear();
  made.set(key, marks);
  return marks;
}

/** A mark as it is painted: the pattern's mark, its points in the world units of the face, and the step it takes against the face's. */
export interface FaceMark {
  mark: Mark;
  /** The points in the plane of the pattern, world units. */
  points: Array<[number, number]>;
  /** Steps from the face's own: -1, 0 or 1. */
  shade: -1 | 0 | 1;
}

/** What a finish paints on one face, before it reaches the screen. */
export interface FaceMarks {
  /** The marks of the pattern over the face. They depend on the finish, the face and its index, never on the camera. */
  marks: Mark[];
  /** What is left of them at this camera's scale and light, in the order it is painted. */
  painted: FaceMark[];
  /** Whether the bodies are painted over a joint step, which shows between them. */
  joints: boolean;
  /** The most marks the face may paint. */
  budget: number;
  /** The affine map from the plane of the pattern (world units) to the screen. */
  toScreen: (u: number, v: number) => Point;
}

/**
 * The marks of the face `index` of a solid's `faces`: the pattern's own, and those that are painted at this camera (`paintFaceFinish` paints them).
 * Exported for the checks that prove the finish does not swim.
 */
export function faceMarks(cam: Camera, faces: readonly Face[], index: number, finish: SurfaceFinish): FaceMarks {
  const face = faces[index];
  const { at, across, down, size, strip } = layOf(faces, index, finish.turn);
  const unit = finish.scale ?? FINISH_SCALE;
  // Three points of the plane give the affine map: the camera is affine, so the face's marks need no other projection.
  const o = cam.project(at);
  const a = cam.project(add3(at, across));
  const b = cam.project(add3(at, down));
  const toScreen = (u: number, v: number): Point => ({ x: o.x + (a.x - o.x) * u + (b.x - o.x) * v, y: o.y + (a.y - o.y) * u + (b.y - o.y) * v });

  const outline = face.points.map(p => {
    const d = sub3(p, at);
    return [dot3(d, across), dot3(d, down)] as [number, number];
  });
  const px = area(outline) * cam.scale * cam.scale;
  const budget = Math.ceil(px / PX_PER_MARK - 1e-6);
  const none: FaceMarks = { marks: [], painted: [], joints: false, budget, toScreen };
  // A face too thin to hold a mark stays plain.
  if (!(size[0] * cam.scale >= MIN_MARK) || !(size[1] * cam.scale >= MIN_MARK)) return none;

  const seed = finish.seed ?? 0;
  const [u0, v0, u1, v1] = [Math.min(...outline.map(p => p[0])), Math.min(...outline.map(p => p[1])), Math.max(...outline.map(p => p[0])), Math.max(...outline.map(p => p[1]))];
  // The tile is the face, so a whole number of stones fits it; the rows are seeded by the part, so they meet round its corners.
  const marks = patternMarks(finish.pattern, cellHash(seed, strip, 0x7ace), seed, [size[0], size[1], u0, v0, u1, v1].map(x => Math.round((x / unit) * 1e6) / 1e6));

  // The light in the plane of the face: a lip is lit by the way it turns, so an upper edge is lit on a wall and the edge on the light's side is on a floor.
  const light: [number, number] = [dot3(across, cam.lightDir), dot3(down, cam.lightDir)];
  const strength = Math.hypot(...light);
  const bodies: FaceMark[] = [];
  const extras: Array<FaceMark & { rank: number }> = [];
  let covered = 0;
  marks.forEach((mark, k) => {
    if (sizeOf(mark) * unit * cam.scale < MIN_MARK) return;
    let shade = mark.shade;
    if (mark.out) {
      const turned = strength < 0.15 ? 0 : (mark.out[0] * light[0] + mark.out[1] * light[1]) / strength;
      if (Math.abs(turned) < LIP_COS) return;
      shade = turned > 0 ? 1 : -1;
    }
    const points = mark.points.map(([u, v]) => [u * unit, v * unit] as [number, number]);
    if (outside({ ...mark, points }, outline)) return;
    const painted: FaceMark = { mark, points, shade };
    if (mark.shape === 'poly' && mark.role !== 'bevel') {
      bodies.push(painted);
      if (mark.role === 'body') covered += area(points);
    } else {
      // Lit lips are the last to go, then by the cell, so a smaller budget paints a part of what a larger one does.
      extras.push({ ...painted, rank: (mark.role === 'bevel' && shade > 0 ? 0 : 2 ** 32) + cellHash(k, mark.cell[0], mark.cell[1]) });
    }
  });
  if (bodies.length > budget) return { ...none, marks };
  extras.sort((x, y) => x.rank - y.rank);
  const painted: FaceMark[] = [...bodies, ...extras.slice(0, budget - bodies.length).map(({ mark, points, shade }) => ({ mark, points, shade }))];
  painted.sort((x, y) => orderOf(x) - orderOf(y));
  return { marks, painted, joints: covered >= 0.5 * area(outline), budget, toScreen };
}

/** What is painted first: the threads beneath, bodies, dark bodies over them (knots), lips from dark to light, then lines (cracks, grain). */
function orderOf({ mark, shade }: FaceMark): number {
  if (mark.shape === 'line') return 9;
  if (mark.role === 'joint') return 0;
  if (mark.role === 'body') return shade < 0 ? 4 : 2 + shade;
  return 6 + shade;
}

/**
 * Paints the finish of the face `index` of a solid's `faces` over its fill: call it with the face already filled in `finish.ramp[step]`. `step` is the
 * place in the finish's ramp of the step the light picked. One path and one fill for each step and kind of mark; no transform, no alpha, no gradient.
 */
export function paintFaceFinish(ctx: CanvasRenderingContext2D, cam: Camera, faces: readonly Face[], index: number, finish: SurfaceFinish, step: number): void {
  const { painted, joints, toScreen } = faceMarks(cam, faces, index, finish);
  const pts = faces[index].points.map(p => cam.project(p));
  if (painted.length === 0) return;
  const color = (shade: number) => finish.ramp[Math.max(0, Math.min(finish.ramp.length - 1, step + shade))];
  const line = (finish.line ?? 0.6) * cam.scale;
  const drawn = finish.brush !== 'clean' && finish.brush !== 'ribbon';

  ctx.save();
  ctx.beginPath();
  trace(ctx, grown(pts, SEAM), true);
  ctx.clip();
  ctx.globalCompositeOperation = 'source-atop';
  if (joints) {
    ctx.beginPath();
    trace(ctx, grown(pts, SEAM), true);
    ctx.fillStyle = color(-1);
    ctx.fill();
  }
  for (let k = 0; k < painted.length; ) {
    const first = painted[k];
    const order = orderOf(first);
    const group: FaceMark[] = [];
    for (; k < painted.length && orderOf(painted[k]) === order; k++) group.push(painted[k]);
    const lines = group.filter(m => m.mark.shape === 'line');
    const polys = group.filter(m => m.mark.shape === 'poly');
    for (const shade of [0, -1, 1] as const) {
      const fills = polys.filter(m => m.shade === shade && !(drawn && m.mark.role === 'bevel'));
      if (fills.length) {
        ctx.beginPath();
        for (const m of fills) trace(ctx, m.points.map(([u, v]) => toScreen(u, v)), true);
        ctx.fillStyle = color(shade);
        ctx.fill();
      }
      const strokes = lines.filter(m => m.shade === shade);
      if (finish.brush === 'clean' && strokes.length) {
        ctx.beginPath();
        for (const m of strokes) trace(ctx, m.points.map(([u, v]) => toScreen(u, v)), false);
        ctx.strokeStyle = color(shade);
        ctx.lineWidth = line;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      } else for (const m of strokes) brushStroke(ctx, m.points.map(([u, v]) => toScreen(u, v)), finish, color(shade), line * 1.6, m);
      // A dry brush draws the lips itself, along their outer edge; it never fills a body.
      if (drawn) for (const m of polys) if (m.shade === shade && m.mark.role === 'bevel') brushStroke(ctx, m.points.slice(0, Math.ceil((m.points.length * 2) / 3)).map(([u, v]) => toScreen(u, v)), finish, color(shade), Math.max(1.4 * cam.scale, line * 2.4), m);
    }
  }
  ctx.restore();
}

/** A polygon with its sides moved out by `d` px. */
function grown(points: Point[], d: number): Point[] {
  const n = points.length;
  let turn = 0;
  points.forEach((p, k) => (turn += p.x * points[(k + 1) % n].y - points[(k + 1) % n].x * p.y));
  const normal = (p: Point, q: Point): Point => {
    const len = (Math.hypot(q.x - p.x, q.y - p.y) || 1) * Math.sign(turn);
    return { x: (q.y - p.y) / len, y: -(q.x - p.x) / len };
  };
  return points.map((p, k) => {
    const a = normal(points[(k - 1 + n) % n], p);
    const b = normal(p, points[(k + 1) % n]);
    // The corner of the two moved sides, held short where they meet at a sharp angle.
    const reach = d / Math.max(0.5, 1 + a.x * b.x + a.y * b.y);
    return { x: p.x + (a.x + b.x) * reach, y: p.y + (a.y + b.y) * reach };
  });
}

/** One stroke of the material's brush, opaque, seeded by the mark's cell. */
function brushStroke(ctx: CanvasRenderingContext2D, points: Point[], finish: SurfaceFinish, color: string, width: number, { mark }: FaceMark): void {
  new StrokeStyle({ renderer: finish.brush, color, width, opaque: true, seed: cellHash(finish.seed ?? 0, mark.cell[0], mark.cell[1]) % 100000 }).render(ctx, points);
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Point[], close: boolean): void {
  ctx.moveTo(points[0].x, points[0].y);
  for (let k = 1; k < points.length; k++) ctx.lineTo(points[k].x, points[k].y);
  if (close) ctx.closePath();
}
