/**
 * @diorama/rig - The sweep of a weapon
 *
 * The crescent a fast edge leaves behind it: widest at the weapon, a point at its oldest end. It is sampled from the clip as
 * finely as its curve asks for on screen, so it is smooth at any speed, and painted in a few opaque theme colors.
 */

import type { Point } from '@diorama/draw';
import { Polygon } from '@diorama/draw';
import { lerp3, type Camera, type Vec3 } from '@diorama/volume';
import type { SkinKit } from './character.js';
import type { Pose } from './pose.js';

/** What `sweepRibbon` draws. */
export interface SweepSpec {
  /** The moving edge in a pose, from its base to its tip: the part of the blade, the claw or the fist that leaves the trail. */
  edge(pose: Pose): [Vec3, Vec3];
  /** Normalized times the sweep grows between: the start of the strike (`beat.strike`) and its extreme (`beat.extreme`). */
  from: number;
  to: number;
  /** Theme colors from the whole crescent to its bright outer line: 1 to 3, opaque. */
  colors: string[];
  /** Longest trail, in normalized time. Default: back to `from`. */
  tail?: number;
}

/** A sweep ready to draw: `object.custom(sweep.at, sweep.draw)`. */
export interface Sweep {
  /** World point it sorts at: the middle of the edge now. */
  at: Vec3;
  draw(ctx: CanvasRenderingContext2D, cam: Camera): void;
  /** The way of the tip on screen, oldest first, and the inner side of the crescent at the same moments. */
  outer: Point[];
  inner: Point[];
}

/** Largest turn between two neighbouring segments of either side, in radians. */
const MOST_TURN = (5.5 * Math.PI) / 180;
const FIRST_SAMPLES = 12;
const MAX_ROUNDS = 12;
/** A sweep shorter than this on screen, in logical px, is not drawn. */
const LEAST_WAY = 2;
/** Each further color covers less of the width and starts later along the way. */
const BANDS = [{ share: 1, start: 0 }, { share: 0.55, start: 0.22 }, { share: 0.2, start: 0.5 }];

/** Width of the crescent at a share `s` of its way, 0 at the oldest end and 1 at the weapon. */
const widthAt = (s: number): number => Math.pow(Math.max(0, s), 1.15);

const turnAt = (a: Point, b: Point, c: Point): number => {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y];
  if (Math.hypot(ux, uy) < 1e-3 || Math.hypot(vx, vy) < 1e-3) return 0;
  return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
};

/**
 * The crescent behind a fast edge on this frame, or nothing when the clip is outside the strike. Draw it on the frames between
 * the wind-up and the extreme, never on the extreme itself: there the weapon has stopped.
 *
 * ```ts
 * const sweep = sweepRibbon(kit, { edge: pose => bladeEdge(pose), from: BEAT12.strike, to: BEAT12.extreme, colors: [RAMPS.metal.base, RAMPS.metal.lit] });
 * if (sweep) object.custom(sweep.at, sweep.draw);
 * ```
 *
 * The base of the edge decides how wide it is: the outer half of a blade reads as speed, the whole blade as a disc.
 */
export function sweepRibbon(kit: SkinKit, spec: SweepSpec): Sweep | undefined {
  if (kit.t <= spec.from || kit.t >= spec.to) return undefined;
  if (spec.colors.length < 1 || spec.colors.length > BANDS.length) throw new Error(`sweepRibbon: give it 1 to ${BANDS.length} colors, got ${spec.colors.length}`);
  const oldest = Math.max(spec.from, kit.t - (spec.tail ?? Infinity));
  const cam = kit.camera;
  const sample = (t: number) => {
    const [base, tip] = spec.edge(kit.poseAt(t)).map(p => cam.project(p));
    const l = Math.hypot(tip.x - base.x, tip.y - base.y) || 1e-6;
    return { t, tip, back: { x: (base.x - tip.x) / l, y: (base.y - tip.y) / l }, length: l };
  };
  let samples = Array.from({ length: FIRST_SAMPLES + 1 }, (_, i) => sample(oldest + ((kit.t - oldest) * i) / FIRST_SAMPLES));
  // The width is the edge as long as it looks now, so the crescent narrows evenly even while the blade turns towards the eye.
  const full = samples[samples.length - 1].length;
  const shape = () => {
    const way = [0];
    for (let i = 1; i < samples.length; i++) way.push(way[i - 1] + Math.hypot(samples[i].tip.x - samples[i - 1].tip.x, samples[i].tip.y - samples[i - 1].tip.y));
    const total = way[way.length - 1];
    const side = (share: number, start: number): Point[] =>
      samples.map((s, i) => {
        const w = full * share * widthAt((way[i] / (total || 1) - start) / (1 - start));
        return { x: s.tip.x + s.back.x * w, y: s.tip.y + s.back.y * w };
      });
    return { total, side };
  };
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const outer = samples.map(s => s.tip);
    const inner = shape().side(1, 0);
    const split = new Set<number>();
    for (let i = 1; i < samples.length - 1; i++) {
      if (Math.max(turnAt(outer[i - 1], outer[i], outer[i + 1]), turnAt(inner[i - 1], inner[i], inner[i + 1])) <= MOST_TURN) continue;
      split.add(i - 1).add(i);
    }
    if (!split.size) break;
    samples = samples.flatMap((s, i) => (split.has(i) ? [s, sample((s.t + samples[i + 1].t) / 2)] : [s]));
  }
  const { total, side } = shape();
  if (total < LEAST_WAY) return undefined;
  const outer = samples.map(s => s.tip);
  const bands = spec.colors.map((color, i) => {
    const { share, start } = BANDS[i];
    return { color, points: [...outer, ...side(share, start).reverse()] };
  });
  const [base, tip] = spec.edge(kit.poseAt(kit.t));
  return {
    at: lerp3(base, tip, 0.5),
    draw: ctx => {
      for (const { color, points } of bands) Polygon.fromPoints(points).fill(ctx, color);
    },
    outer,
    inner: side(1, 0),
  };
}
