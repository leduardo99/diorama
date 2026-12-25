/**
 * @diorama/rig - Follow-through of loose parts
 *
 * A cloth strip, a braid or a hanging charm drawn rigid makes the whole body read as one piece of wood. `followThrough`
 * simulates such a part once per clip, at a fixed step from an identical start, and answers any normalized time from the
 * recorded states: a frame never depends on the frame drawn before it, and every facing shows the same motion.
 */

import { Frame3 } from '@diorama/volume';
import { add3, cross3, dot3, len3, lerp3, norm3, scale3, sub3, vec3, type Vec3 } from '@diorama/volume';
import type { Clip } from './clips.js';
import { solvePose, type Pose } from './pose.js';
import type { SkeletonSpec } from './skeleton.js';

/** A round limb a loose part stays outside of: everything within `radius` of the line between two points of the pose. */
export interface FollowClear {
  from(pose: Pose): Vec3;
  to(pose: Pose): Vec3;
  /** World units: the limb's own radius plus half the thickness of the part. */
  radius: number;
  /**
   * Half the width of a flat part, in world units: a limb then lifts a cloth it only meets off centre, instead of letting its
   * middle line slip past. Default 0 (a rope).
   */
  wide?: number;
}

/** What a loose part is and how it moves. */
export interface FollowSpec {
  /** Where the part is attached: a point on the surface of the body, computed from the pose. */
  root(pose: Pose): Vec3;
  /** The direction the part hangs or points at rest (its length does not matter). */
  rest(pose: Pose): Vec3;
  /** Length of the part, in world units. */
  length: number;
  /** Straight pieces of the chain. Default 5. */
  segments?: number;
  /** Pull towards the rest direction, 1/s²: 0 is a rope, 60 a heavy cloth or a braid (the default), 400 a stiff feather. */
  stiffness?: number;
  /** Resistance of the air, 1/s: how far the ground speed blows the part back, and how soon a swing dies. Default 3. */
  drag?: number;
  /** World units per second². Default 460, about right for a person 80 units tall; scale it with the size of the people of the project. */
  gravity?: number;
  /** Largest bend between two neighbouring segments, in degrees. Default 35. The first segment turns freely at the root. */
  limit?: number;
  /**
   * Limbs the part must not enter, the one it hangs over first (a thigh, then its shin). A point that enters comes out on
   * the side the part is attached to, so a cloth over a thigh is lifted by it and never slips behind it.
   */
  clear?: FollowClear[];
}

/** The points of a loose part at normalized time `t`, from its root to its tip, in the facing of `frame` (`pose.frame`). */
export type FollowPath = (t: number, frame: Frame3) => Vec3[];

/** Fixed steps per second of clip, at least; the count is a multiple of `STEP_GRID`, so the frames of the usual sheets fall on a step. */
const STEPS_PER_SECOND = 480;
const STEP_GRID = 240;
/** Damping ratio of the pull towards the rest direction: under 1, so the part still swings past and comes back. */
const DAMPING = 0.5;
/** Half the time the path of the root is averaged over, in seconds. */
const SMOOTH_SECONDS = 0.06;
/** A loop repeats its cycle until the state at the seam moves less than this between two rounds, in world units. */
const SEAM = 0.01;
const MAX_ROUNDS = 98;
/** The widest seam a loop may keep after the last round. */
const SEAM_MOST = 0.045;
/** Rounds after which a loop that still wanders gets more damping. */
const CALM_EVERY = 14;
/** Seconds a one-shot clip may take to come to rest on its first pose before it plays. */
const SETTLE_SECONDS = 8;

const cache = new WeakMap<FollowSpec, WeakMap<Clip, { skeleton: SkeletonSpec; path: FollowPath }>>();

/**
 * The motion of a loose part over a clip: it trails the body, swings past it and settles, and the speed the character
 * travels at blows it back. Use it for parts that hang from the body (cloth, hair, a charm, a strap), never for a limb,
 * armour or anything with a joint of its own: a spring on a structural part turns the body to rubber.
 *
 * Give it to a `Tube`, or build a strip along the points:
 *
 * ```ts
 * const points = followThrough(kit.skeleton, kit.clip, SASH)(kit.t, pose.frame);
 * object.add(new Tube(points, { start: 5, end: 3 }), VOLUMES.cloth);
 * ```
 *
 * The simulation runs on the first call for a clip and is remembered for the same `spec` object, so declare the spec once,
 * outside the skin. `spec.root`, `rest` and `clear` receive the pose in one fixed facing. A loop repeats its cycle until
 * the end meets the start, with more damping when it would wander for ever; a clip that plays once starts from the part at
 * rest on its first pose. Throws, naming the clip and the gap, when a loop does not come to repeat itself (a pull far too
 * stiff for the step).
 */
export function followThrough(skeleton: SkeletonSpec, clip: Clip, spec: FollowSpec): FollowPath {
  let clips = cache.get(spec);
  if (!clips) cache.set(spec, (clips = new WeakMap()));
  const known = clips.get(clip);
  if (known && known.skeleton === skeleton) return known.path;
  const path = bake(skeleton, clip, spec);
  clips.set(clip, { skeleton, path });
  return path;
}

/** What the body gives the chain at one step. */
interface Anchor {
  root: Vec3;
  rest: Vec3;
  limbs: Limb[];
}

interface Limb {
  a: Vec3;
  b: Vec3;
  radius: number;
  /** Unit direction across the limb a point comes out in: the side the part is attached to. */
  out: Vec3;
  /** Unit direction square to the limb and to `out`: the width of a flat part lies along it. */
  side: Vec3;
  wide: number;
}

function bake(skeleton: SkeletonSpec, clip: Clip, spec: FollowSpec): FollowPath {
  const n = spec.segments ?? 5;
  if (!(spec.length > 0) || !Number.isInteger(n) || n < 1) throw new Error(`followThrough: a part needs a length above 0 and a whole number of segments, got ${spec.length} and ${n}`);
  const segment = spec.length / n;
  const stiffness = spec.stiffness ?? 60;
  const drag = spec.drag ?? 3;
  const gravity = spec.gravity ?? 460;
  // The pull is a damped spring held by the body: without its damping, the bob of a walk feeds the swing until it never repeats.
  let damping = 2 * DAMPING * Math.sqrt(stiffness);
  const limit = ((spec.limit ?? 35) * Math.PI) / 180;

  const steps = STEP_GRID * Math.max(1, Math.ceil((clip.seconds * STEPS_PER_SECOND) / STEP_GRID));
  const dt = clip.seconds / steps;
  // Yaw 0 looks along +x, so a point of this pose reads as (forward, right, up) of the creature.
  const canonical = Frame3.facing(vec3(0, 0, 0), 0);
  const anchors: Anchor[] = Array.from({ length: steps + 1 }, (_, k) => {
    const pose = solvePose(skeleton, canonical, clip.drive(clip.loop ? (k % steps) / steps : k / steps));
    const root = spec.root(pose);
    const lines = (spec.clear ?? []).map(c => ({ a: c.from(pose), b: c.to(pose), radius: c.radius, wide: c.wide ?? 0 }));
    const side = lines.length ? across(sub3(root, lines[0].a), lines[0]) : root;
    const limbs = lines.map(l => {
      const out = norm3(across(side, l));
      return { ...l, out, side: norm3(cross3(sub3(l.b, l.a), out)) };
    });
    return { root, rest: norm3(spec.rest(pose)), limbs };
  });
  // A foot that lands stops the hips within one step: far harder than cloth is ever shaken, and between two drawn frames.
  // The part is simulated on the smoothed path of its root, and carried the rest of the way when it is recorded.
  const eased = smoothed(anchors.map(a => a.root), Math.round(SMOOTH_SECONDS / dt), clip.loop);
  const offset = anchors.map((a, k) => sub3(a.root, eased[k]));
  const soft = anchors.map((a, k) => ({ ...a, root: eased[k], limbs: a.limbs.map(l => ({ ...l, a: sub3(l.a, offset[k]), b: sub3(l.b, offset[k]) })) }));
  // The ground the body covers in each step. Points live in the creature's frame, speeds in the world: still air and
  // the body's own acceleration both act on the part without a force of their own.
  const covered = Array.from({ length: steps }, (_, k) => clip.speed * dt + (clip.travel ? clip.travel((k + 1) / steps) - clip.travel(k / steps) : 0));

  let points = Array.from({ length: n + 1 }, (_, i) => add3(soft[0].root, scale3(soft[0].rest, segment * i)));
  let speeds = points.map(() => vec3(0, 0, 0));
  const step = (at: Anchor, forward: number): void => {
    const carried = scale3(add3(sub3(at.root, points[0]), vec3(forward, 0, 0)), 1 / dt);
    const next = points.map((p, i) => {
      if (i === 0) return at.root;
      const pull = sub3(add3(at.root, scale3(at.rest, segment * i)), p);
      const v = add3(speeds[i], scale3(add3(add3(scale3(pull, stiffness), scale3(carried, damping)), vec3(0, 0, -gravity)), dt));
      return sub3(add3(p, scale3(v, dt / (1 + (drag + damping) * dt))), vec3(forward, 0, 0));
    });
    relax(next, at.limbs, segment, limit);
    speeds = next.map((q, i) => scale3(add3(sub3(q, points[i]), vec3(forward, 0, 0)), 1 / dt));
    points = next;
  };

  const record: Vec3[][] = [];
  const keep = (k: number): void => { record.push(exact(points.map(p => add3(p, offset[k])), anchors[k].limbs, segment, limit)); };
  if (clip.loop) {
    let gap = Infinity;
    for (let round = 1; round <= MAX_ROUNDS && !(gap <= SEAM); round++) {
      // A limb that kicks the part can send it round a longer path every time: calm it in steps until it repeats.
      if (round > 1 && round % CALM_EVERY === 1) damping = damping * 1.4 + 2;
      const start = points;
      record.length = 0;
      keep(0);
      for (let k = 0; k < steps; k++) {
        step(soft[k + 1], covered[k]);
        keep(k + 1);
      }
      gap = Math.max(...points.map((p, i) => len3(sub3(p, start[i]))));
    }
    if (!(gap <= SEAM_MOST)) throw new Error(`followThrough: the loop "${clip.name}" of "${skeleton.name}" does not close, its end stays ${gap.toFixed(2)} units from its start after ${MAX_ROUNDS} rounds; lower the stiffness or shorten the part`);
  } else {
    for (let k = 0; k < SETTLE_SECONDS / dt; k++) {
      step(soft[0], 0);
      if (k * dt > 0.25 && Math.max(...speeds.map(len3)) < 0.05) break;
    }
    speeds = points.map(() => vec3(0, 0, 0));
    keep(0);
    for (let k = 0; k < steps; k++) {
      step(soft[k + 1], covered[k]);
      keep(k + 1);
    }
  }

  return (t, frame) => {
    // t = 1 is the recorded end of the clip, not its start: a seam that hitches can be measured.
    const u = t >= 0 && t <= 1 ? t : clip.loop ? ((t % 1) + 1) % 1 : Math.max(0, Math.min(1, t));
    const x = u * steps;
    const k = Math.min(steps - 1, Math.floor(x));
    return record[k].map((p, i) => {
      const q = lerp3(p, record[k + 1][i], x - k);
      return frame.at(q.x, q.y, q.z);
    });
  };
}

/** The points averaged over `half` samples to each side with a bell of weights; a loop wraps, its last sample being its first again. */
function smoothed(points: Vec3[], half: number, loop: boolean): Vec3[] {
  const n = points.length;
  const weights = Array.from({ length: 2 * half + 1 }, (_, i) => 1 + Math.cos((Math.PI * (i - half)) / (half + 1)));
  const total = weights.reduce((s, w) => s + w, 0);
  return points.map((_, k) => {
    let sum = vec3(0, 0, 0);
    weights.forEach((w, i) => {
      const at = k + i - half;
      const q = points[loop ? ((at % (n - 1)) + (n - 1)) % (n - 1) : Math.max(0, Math.min(n - 1, at))];
      sum = add3(sum, scale3(q, w / total));
    });
    return sum;
  });
}

/** Rounds of the constraints in each step. */
const ROUNDS = 12;

/**
 * Pulls a chain towards its constraints, in place: every correction is shared by the two points it joins, so it moves the
 * chain without adding speed to it. Close to exact, not exact: `exact` finishes what is recorded, never what is simulated.
 */
function relax(p: Vec3[], limbs: Limb[], segment: number, limit: number): void {
  // A bend limit is a least distance between a point and the one two places before it.
  const reach = 2 * segment * Math.cos(limit / 2);
  const join = (i: number, j: number, length: number, onlyApart: boolean): void => {
    const d = sub3(p[j], p[i]);
    const l = len3(d) || 1e-9;
    if (onlyApart && l >= length) return;
    const off = scale3(d, (l - length) / l);
    if (i === 0) p[j] = sub3(p[j], off);
    else {
      p[i] = add3(p[i], scale3(off, 0.5));
      p[j] = sub3(p[j], scale3(off, 0.5));
    }
  };
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 2; i < p.length; i++) join(i - 2, i, reach, true);
    for (let i = 1; i < p.length; i++) for (const limb of limbs) p[i] = outside(p[i], limb) ?? p[i];
    for (let i = 1; i < p.length; i++) join(i - 1, i, segment, false);
  }
}

/** A chain from root to tip on its exact constraints: segment lengths, bend limit, outside the limbs. */
function exact(points: Vec3[], limbs: Limb[], segment: number, limit: number): Vec3[] {
  const p = points.slice();
  for (let i = 1; i < p.length; i++) {
    const before = i > 1 ? norm3(sub3(p[i - 1], p[i - 2])) : undefined;
    const place = (): void => {
      const d = norm3(sub3(p[i], p[i - 1]));
      p[i] = add3(p[i - 1], scale3(before ? bent(before, d, limit) : d, segment));
    };
    place();
    for (let round = 0; round < 6; round++) {
      let moved = false;
      for (const limb of limbs) {
        const out = outside(p[i], limb);
        if (!out) continue;
        p[i] = out;
        moved = true;
      }
      if (!moved) break;
      place();
    }
  }
  return p;
}

/** Direction `d` turned back until it is at most `limit` radians from `from`. */
function bent(from: Vec3, d: Vec3, limit: number): Vec3 {
  const cos = Math.max(-1, Math.min(1, dot3(from, d)));
  if (Math.acos(cos) <= limit) return d;
  const side = norm3(sub3(d, scale3(from, cos)));
  return add3(scale3(from, Math.cos(limit)), scale3(side, Math.sin(limit)));
}

/** The part of `v` square to the line of a limb. */
function across(v: Vec3, limb: { a: Vec3; b: Vec3 }): Vec3 {
  const axis = norm3(sub3(limb.b, limb.a));
  return sub3(v, scale3(axis, dot3(v, axis)));
}

/** Where a point inside a limb comes out of it, on the limb's `out` side, or nothing when it is outside. */
function outside(p: Vec3, limb: Limb): Vec3 | undefined {
  const axis = sub3(limb.b, limb.a);
  const u = Math.max(0, Math.min(1, dot3(sub3(p, limb.a), axis) / (dot3(axis, axis) || 1)));
  const from = sub3(p, lerp3(limb.a, limb.b, u));
  const beside = Math.max(-limb.wide, Math.min(limb.wide, dot3(from, limb.side)));
  const away = sub3(from, scale3(limb.side, beside));
  if (len3(away) >= limb.radius) return undefined;
  const b = dot3(away, limb.out);
  return add3(p, scale3(limb.out, Math.sqrt(Math.max(0, b * b - dot3(away, away) + limb.radius * limb.radius)) - b));
}
