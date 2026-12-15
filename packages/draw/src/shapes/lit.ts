/**
 * Which step of a ramp a lit surface takes (VOL-01, D-12): the quantizer between a light and the few colors a hand-painted
 * form is made of. It knows no finish and no camera. A surface with an outward normal, a light and the number of steps of
 * its ramp give one step index, so a form is never shaded by a continuous gradient: each region is one step, and the step
 * is the same one every time for the same normal and the same light.
 *
 * Volume uses it for the faces of solids and the bands of round parts; the cutout finish picks its one shade step with it.
 */

/** A direction or a normal: x, y and z in the space of the scene. It need not be unit length. */
export interface Direction3 {
  x: number;
  y: number;
  z: number;
}

/** The light a surface is judged against: the unit direction towards it and the light a face turned away from it still gets. */
export interface StepLight {
  /** Direction from the surface towards the light; normalized here, so a lock's vector fits. */
  dir: Direction3;
  /** Light received in shadow, 0 to 1. Default {@link AMBIENT_REF}. */
  ambient?: number;
}

/** The most steps a ramp is shaded with. A longer ramp is sampled down to this many colors (D-40). */
export const MAX_STEPS = 5;
/** The fewest steps a form is shaded with: dark, base and lit. */
export const MIN_STEPS = 3;

/** The ambient light the cut points below were tuned at, and the default of the lock's `light.ambient`. */
export const AMBIENT_REF = 0.35;

/**
 * Where one step ends and the next begins, as a share of the light a surface faces (0 in the dark, 1 facing the light), at
 * {@link AMBIENT_REF}. Three steps are the tuned dark / base / lit of the engine's three-tone ramps; four and five split the
 * range further, never nearer the dark end than the lit one.
 */
const CUTS: Record<number, readonly number[]> = {
  2: [0.5],
  3: [0.22, 0.62],
  4: [0.15, 0.4, 0.7],
  5: [0.12, 0.3, 0.52, 0.75],
};

function cutsOf(steps: number): readonly number[] {
  const n = Math.max(2, Math.min(MAX_STEPS, Math.round(steps)));
  return CUTS[n];
}

/**
 * The step (0 = darkest) of a surface that faces the light by `amount`, 0 to 1 (the Lambert term, with no ambient). Use it when
 * the amount is already known; `rampStepFor` is the one that starts from a normal and a light.
 */
export function stepOfAmount(amount: number, steps: number): number {
  const cuts = cutsOf(steps);
  const t = Math.max(0, Math.min(1, amount));
  let step = 0;
  for (const cut of cuts) if (t >= cut) step++;
  return step;
}

/**
 * The step index, 0 (darkest) to `steps - 1`, of a surface with this outward normal under this light: the Lambert term plus
 * the ambient light, cut into `steps` levels (2 to 5; more are clamped to 5). The cut points sit in brightness, tuned at the
 * default ambient, so a higher ambient lifts every surface towards the lit steps and a lower one deepens the shadow, and at
 * the default the steps are the ones the engine always had.
 */
export function rampStepFor(normal: Direction3, light: StepLight, steps: number): number {
  const ambient = Math.max(0, Math.min(1, light.ambient ?? AMBIENT_REF));
  const n = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const l = Math.hypot(light.dir.x, light.dir.y, light.dir.z) || 1;
  const lambert = Math.max(0, (normal.x * light.dir.x + normal.y * light.dir.y + normal.z * light.dir.z) / (n * l));
  const brightness = ambient + (1 - ambient) * lambert;
  let step = 0;
  for (const cut of cutsOf(steps)) if (brightness >= AMBIENT_REF + (1 - AMBIENT_REF) * cut) step++;
  return step;
}
