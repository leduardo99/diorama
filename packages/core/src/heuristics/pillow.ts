/**
 * LT-02, pillow shading (CHK-03, D-39): the first heuristic (A2) check, on volume sheets as RGBA. Pillow shading is shading from the outline
 * inward: a form gets lighter the farther a pixel is from its edge, whatever the light is. A form lit from the lock's light does not: its
 * lightness follows the direction of the light. So, inside each shape of each cell and leaving the ink contour out, the check
 * correlates OKLab lightness with the distance to the edge and with the position along the light's axis, and flags a shape that follows the
 * first and not the second, which a radial fit about the shape's middle explains better than a plane does.
 *
 * Every number is in `PILLOW_LIMITS` and is Diorama's own convention until the calibration set measures it. The check reads no pixel cell grid:
 * it works at whatever scale the sheet was written.
 */

import type { Check, CheckInput, Finding } from '../checks.js';
import { alphaMask, connectedRegions, cropRgba, distanceToEdge } from '../measure/mask.js';
import { fitPlane, fitRadial, lightnessOf, pearson } from '../measure/fit.js';
import { PILLOW_LIMITS, PILLOW_THRESHOLD_TEXT } from './thresholds.js';

/** The unit vectors, in image coordinates (x to the right, y down), that point from a shape toward each compass direction of a lock's light. */
const TOWARD_LIGHT: Record<string, readonly [number, number]> = {
  n: [0, -1],
  ne: [Math.SQRT1_2, -Math.SQRT1_2],
  e: [1, 0],
  se: [Math.SQRT1_2, Math.SQRT1_2],
  s: [0, 1],
  sw: [-Math.SQRT1_2, Math.SQRT1_2],
  w: [-1, 0],
  nw: [-Math.SQRT1_2, -Math.SQRT1_2],
};

/** Where the lock's light comes from, as a unit vector in image coordinates: its compass direction, the first two numbers of a vector (x to the right, y down, pointing toward the light), or north-west when the lock says neither. */
export function lightAxisOf(lock: unknown): readonly [number, number] {
  const light = lock !== null && typeof lock === 'object' ? (lock as { light?: unknown }).light : undefined;
  if (light !== null && typeof light === 'object') {
    const { direction, vector } = light as { direction?: unknown; vector?: unknown };
    if (typeof direction === 'string' && Object.prototype.hasOwnProperty.call(TOWARD_LIGHT, direction)) return TOWARD_LIGHT[direction];
    if (Array.isArray(vector) && typeof vector[0] === 'number' && typeof vector[1] === 'number') {
      const length = Math.hypot(vector[0], vector[1]);
      if (length > 0) return [vector[0] / length, vector[1] / length];
    }
  }
  return TOWARD_LIGHT.nw;
}

/** What was measured in one shape, for the finding's evidence. */
export interface PillowMeasure {
  /** The shape's interior in art pixels. */
  interior: number;
  tones: number;
  edgeCorrelation: number;
  lightCorrelation: number;
  radialR2: number;
  planeR2: number;
}

/**
 * Measures one shape of a cell: its interior (opaque pixels farther from the edge than the contour ring), the tones it holds and the
 * correlations. Returns null when the shape has too little to measure: fewer interior art pixels or tones than the limits.
 */
function measureShape(
  raster: { data: Uint8Array },
  indices: number[],
  distance: Float32Array,
  width: number,
  scale: number,
  axis: readonly [number, number],
): (PillowMeasure & { cx: number; cy: number }) | null {
  const ring = PILLOW_LIMITS.ringArtPixels * scale;
  const xs: number[] = [];
  const ys: number[] = [];
  const lightness: number[] = [];
  const dist: number[] = [];
  for (const at of indices) {
    if (distance[at] <= ring || raster.data[at * 4 + 3] < PILLOW_LIMITS.interiorAlpha) continue;
    xs.push(at % width);
    ys.push(Math.floor(at / width));
    lightness.push(lightnessOf(raster.data[at * 4], raster.data[at * 4 + 1], raster.data[at * 4 + 2]));
    dist.push(distance[at]);
  }
  const interior = xs.length / (scale * scale);
  if (interior < PILLOW_LIMITS.minInteriorArtPixels) return null;

  // A tone is a lightness step (OKLab L cut into steps of toneStep) holding at least toneShare of the interior: anti-aliasing and noise make
  // dozens of distinct values, so counting values would find tones in a flat fill.
  const steps = new Map<number, number>();
  for (const value of lightness) {
    const step = Math.floor(value / PILLOW_LIMITS.toneStep);
    steps.set(step, (steps.get(step) ?? 0) + 1);
  }
  let tones = 0;
  for (const count of steps.values()) if (count >= PILLOW_LIMITS.toneShare * lightness.length) tones++;
  if (tones < PILLOW_LIMITS.minTones) return null;

  let cx = 0;
  let cy = 0;
  for (let i = 0; i < xs.length; i++) { cx += xs[i]; cy += ys[i]; }
  cx /= xs.length;
  cy /= xs.length;
  const along = new Float64Array(xs.length);
  for (let i = 0; i < xs.length; i++) along[i] = (xs[i] - cx) * axis[0] + (ys[i] - cy) * axis[1];
  return {
    interior,
    tones,
    edgeCorrelation: pearson(lightness, dist),
    lightCorrelation: pearson(lightness, along),
    radialR2: fitRadial(xs, ys, lightness, cx, cy).r2,
    planeR2: fitPlane(xs, ys, lightness).r2,
    cx,
    cy,
  };
}

/**
 * Whether a measure is pillow shading: lighter toward the middle (strictly past the limit), not along the light (strictly under it), and fitted by a
 * radial about the middle at least as well as the limit asks and better than by a plane (a light from one side is a plane).
 */
export function isPillow(measure: PillowMeasure): boolean {
  return (
    measure.edgeCorrelation > PILLOW_LIMITS.edgeCorrelationMin &&
    Math.abs(measure.lightCorrelation) < PILLOW_LIMITS.lightCorrelationMax &&
    measure.radialR2 >= PILLOW_LIMITS.radialR2Min &&
    measure.radialR2 > measure.planeR2
  );
}

/** The role an atlas gives its sheet (`meta.data.role`), or undefined when it has none or the sheet has no atlas. */
function roleOf(atlas: unknown): string | undefined {
  const meta = atlas !== null && typeof atlas === 'object' ? (atlas as { meta?: unknown }).meta : undefined;
  const data = meta !== null && typeof meta === 'object' ? (meta as { data?: unknown }).data : undefined;
  const role = data !== null && typeof data === 'object' ? (data as { role?: unknown }).role : undefined;
  return typeof role === 'string' ? role : undefined;
}

/** Two decimals, with no negative zero: a correlation of -0.001 reads as 0.00. */
const two = (value: number): string => {
  const text = value.toFixed(2);
  return text === '-0.00' ? '0.00' : text;
};

/** The pillow-shaded shapes of a sheet, one finding each, located at the shape's middle in art pixels from its cell's top left. */
export function pillowFindings(input: CheckInput): Finding[] {
  const findings: Finding[] = [];
  const role = roleOf(input.atlas);
  if (role !== undefined && (PILLOW_LIMITS.skippedRoles as readonly string[]).includes(role)) return findings;
  const axis = lightAxisOf(input.lock);
  for (const cell of input.cells) {
    if (cell.width === 0 || cell.height === 0) continue;
    const raster = cropRgba(input.pixels, input.width, cell.x, cell.y, cell.width, cell.height);
    const mask = alphaMask(raster, PILLOW_LIMITS.alphaCutoff);
    const distance = distanceToEdge(mask, raster.width, raster.height);
    const { label, sizes } = connectedRegions(mask, raster.width, raster.height);
    const members: number[][] = sizes.map(() => []);
    for (let at = 0; at < label.length; at++) if (label[at] > 0) members[label[at] - 1].push(at);
    for (const indices of members) {
      const measure = measureShape(raster, indices, distance, raster.width, input.scale, axis);
      if (measure === null || !isPillow(measure)) continue;
      findings.push({
        rule: 'LT-02',
        tier: 'A2',
        sheet: input.sheet,
        cell: cell.index,
        frame: cell.frame,
        x: Math.round(measure.cx / input.scale),
        y: Math.round(measure.cy / input.scale),
        measured: `edge ${two(measure.edgeCorrelation)}, light ${two(measure.lightCorrelation)} (radial R2 ${two(measure.radialR2)}, plane R2 ${two(measure.planeR2)}, ${Math.round(measure.interior)} px, ${measure.tones} tones)`,
        threshold: PILLOW_THRESHOLD_TEXT,
        hint: 'Shade from the light, not from the outline: pick each step of the ramp from the side of the form that faces the lock\'s light, and put the shadow on the side away from it.',
      });
    }
  }
  return findings;
}

/** The check `check` runs on every sheet of a volume project: LT-02, a heuristic (A2) rule, so a finding is a warning until the rule is promoted for the direction. */
export const pillowShading: Check = { id: 'pillow-shading', rules: ['LT-02'], tier: 'A2', scope: 'sheet', run: pillowFindings };
