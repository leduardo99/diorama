/**
 * @diorama/rig - Keyframe tracks and easing
 *
 * Values sampled at normalized time t in 0..1, plus the rhythm every deliberate action uses:
 * anticipation, apex hold, strike with overshoot, extreme hold, settle, recovery.
 */

/** An easing curve on 0..1. */
export type Ease = (t: number) => number;

export const linear: Ease = t => t;
/** Ease in and out (smoothstep). The default between keys. */
export const smooth: Ease = t => t * t * (3 - 2 * t);
export const easeOutCubic: Ease = t => 1 - Math.pow(1 - t, 3);
export const easeInCubic: Ease = t => t * t * t;
/** Gentler than easeOutCubic: over a 3-frame strike it splits the motion about 56/33/11%. */
export const easeOutQuad: Ease = t => 1 - (1 - t) * (1 - t);

/** A key: [time, value], or [time, value, ease] where the ease shapes the segment ending at this key. */
export type Key = [number, number] | [number, number, Ease];

/** Value of a keyed track at time t (clamped to the first and last keys). */
export function track(t: number, keys: Key[]): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const k1 = keys[i];
    if (t <= k1[0]) {
      const k0 = keys[i - 1];
      const ease = k1[2] ?? smooth;
      const u = (t - k0[0]) / (k1[0] - k0[0] || 1);
      return k0[1] + (k1[1] - k0[1]) * ease(u);
    }
  }
  return keys[keys.length - 1][1];
}

/**
 * Timing of one deliberate action, as normalized times. Every value keyed with `beat` passes
 * through: rest → windup (apex) → hold → strike (extreme, past the target) → hold → settle
 * (target) → rest.
 */
export interface Beat {
  /** End of the anticipation (the apex pose). */
  apex: number;
  /** End of the apex hold; the strike starts here. */
  strike: number;
  /** End of the strike: the extreme pose, past the target. */
  extreme: number;
  /** End of the extreme hold. */
  hold: number;
  /** Back on the target pose. */
  settle: number;
  /** Back at rest. Default 1; `beatFor` sets the last frame of the sheet, so the action ends on the pose it began with. */
  rest?: number;
  /** How the strike spends its time. Default `easeOutQuad`, whose first frame of 3 takes over half of the way. */
  ease?: Ease;
  /** Length of one frame of the sheet the beat was made for (`beatFor`). */
  frame?: number;
}

/** Default rhythm (about 25 frames at 60 Hz for a 0.42 s action). */
export const BEAT: Beat = { apex: 0.17, strike: 0.24, extreme: 0.37, hold: 0.49, settle: 0.64 };

/**
 * Keys one channel through a beat: `rest` → `apex` (creeping by `creep` during the hold) →
 * `extreme` (eased out) → `target` → back to `rest` at t = 1. The difference between
 * `extreme` and `target` is the overshoot.
 */
export function beat(t: number, b: Beat, rest: number, apex: number, extreme: number, target: number, creep = 0): number {
  const hold = extreme + (target - extreme) * 0.25;
  // With no apex hold there is no time to creep in, and the drift would be a jump.
  const crept = b.ease && b.strike <= b.apex ? apex : apex + creep;
  return track(t, [
    [0, rest],
    [b.apex, apex],
    [b.strike, crept],
    [b.extreme, extreme, b.ease ?? easeOutQuad],
    [b.hold, hold],
    [b.settle, target],
    [b.rest ?? 1, rest],
  ]);
}

/** A strike fastest in its middle: over 3 frames it splits the way about 31/44/25%. */
export const easeStrike: Ease = t => 0.2 * t + 0.8 * smooth(Math.pow(t, 0.92));

/** Lengths of the parts of a beat, counted in frames of the sheet (see `beatFor`). */
export interface BeatFrames {
  /** From rest to the apex. Default 1, longer on longer sheets. */
  windup?: number;
  /** Creeping on the apex. Default 1, or 0 under 10 frames. */
  hold?: number;
  /** From the apex to the extreme. Default 3, and never less: fewer read as a teleport. */
  strike?: number;
  /** Frames shown on the extreme, the hit frame included. Default 2, or 3 from 16 frames; at least 2. */
  extreme?: number;
  /** From the extreme back to the target. Default 1, longer on longer sheets. */
  settle?: number;
}

/**
 * A beat made for a sheet of `frames` frames: every one of its times falls on a frame, so the apex, the extreme (put the
 * `hit` event on it: `beat.extreme`) and the return to rest on the last frame are drawn as they were keyed, and the strike
 * takes at least 3 frames, the fastest in the middle (`easeStrike`). What the parts leave over is the recovery.
 *
 * Build an action from the fewest frames that read, 8 to 12, and give a longer sheet to the wind-up of a heavier blow:
 * `beatFor(16, { windup: 6 })`. Throws when the parts do not fit, naming the number of frames they need.
 */
export function beatFor(frames: number, parts: BeatFrames = {}): Beat {
  const spare = Math.max(0, frames - 8);
  const windup = parts.windup ?? 1 + Math.floor(spare / 4);
  const hold = parts.hold ?? (spare >= 2 ? 1 : 0);
  const strike = parts.strike ?? 3;
  const extreme = parts.extreme ?? (spare >= 8 ? 3 : 2);
  const settle = parts.settle ?? 1 + Math.floor(spare / 6);
  for (const [name, value, least] of [['windup', windup, 1], ['hold', hold, 0], ['strike', strike, 3], ['extreme', extreme, 2], ['settle', settle, 1]] as const) {
    if (!Number.isInteger(value) || value < least) throw new Error(`beatFor: "${name}" is a whole number of frames, ${least} or more, got ${value}`);
  }
  // Frame 0 is the rest pose, and so is the last one, at least one frame after the settle.
  const settled = windup + hold + strike + (extreme - 1) + settle;
  const needed = settled + 2;
  if (!(frames >= needed)) throw new Error(`beatFor: ${frames} frames do not hold this beat, it needs ${needed} (wind-up ${windup}, hold ${hold}, strike ${strike}, extreme ${extreme}, settle ${settle}, and the rest pose at both ends)`);
  const at = (frame: number): number => frame / frames;
  return {
    apex: at(windup),
    strike: at(windup + hold),
    extreme: at(windup + hold + strike),
    hold: at(windup + hold + strike + extreme - 1),
    settle: at(settled),
    rest: at(frames - 1),
    ease: easeStrike,
    frame: at(1),
  };
}

/** Bell-shaped 0..1..0 bump with zero slope at both ends (16 u² (1 − u)²). */
export const bell = (u: number): number => 16 * u * u * (1 - u) * (1 - u);

/**
 * A bump between t0 and t1 and 0 everywhere else: `bell` over the window, guarded. `bell` alone
 * is not clamped (outside 0..1 it grows again), so windowed motions (a tap, a claw flick, a jump
 * arc) use this. Keep t1 < 1 in loops, or the bump is cut at the seam.
 */
export function bump(t: number, t0: number, t1: number): number {
  const u = (t - t0) / (t1 - t0);
  return u > 0 && u < 1 ? bell(u) : 0;
}
