/**
 * CL-02, ramp order (CHK-02, D-05): along each ramp of the lock, from the dark end to the light end, OKLab lightness rises at every step.
 * A step that gains no more than `THRESHOLDS['CL-02']` (rounding noise, a millionth) counts as no gain, so two steps of equal lightness
 * fail, and so does a step that goes darker. A ramp is judged once, at its first bad step. This is a check of the lock, run once per
 * project; the palette import calls the same function (`rampOrderFindings`) for the notes of its proposal, so the rule is computed in one place.
 */

import { hexToOklab } from '@diorama/core/color';
import type { Check, Finding } from '@diorama/core/checks';
import { lockFinding } from './lock-finding.js';
import { THRESHOLDS } from './thresholds.js';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The ramps of a lock as lists of token names with their colors, skipping a token the lock does not define or does not write as `#rrggbb`. */
export function rampsOf(lock: unknown): { name: string; steps: { token: string; hex: string }[] }[] {
  const palette = isRecord(lock) && isRecord(lock.palette) ? lock.palette : null;
  if (palette === null || !isRecord(palette.tokens) || !isRecord(palette.ramps)) return [];
  const tokens = palette.tokens;
  const ramps: { name: string; steps: { token: string; hex: string }[] }[] = [];
  for (const [name, list] of Object.entries(palette.ramps)) {
    if (!Array.isArray(list)) continue;
    const steps: { token: string; hex: string }[] = [];
    for (const token of list) {
      const hex = typeof token === 'string' ? tokens[token] : undefined;
      if (typeof token === 'string' && typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) steps.push({ token, hex: hex.toLowerCase() });
    }
    ramps.push({ name, steps });
  }
  return ramps;
}

/** A pair of consecutive steps of a ramp that does not get lighter, as the check found it. */
export interface RampStep {
  ramp: string;
  from: { token: string; hex: string };
  to: { token: string; hex: string };
  /** The OKLab lightness gained from `from` to `to`; at or below the threshold it is a finding. */
  gain: number;
}

/** The first bad step of each ramp of a lock, in the order the lock lists them: a gain at or below `minGain` (the threshold of CL-02 unless a test asks for another) is bad. */
export function badRampSteps(lock: unknown, minGain: number = THRESHOLDS['CL-02']): RampStep[] {
  const found: RampStep[] = [];
  for (const { name, steps } of rampsOf(lock)) {
    for (let i = 1; i < steps.length; i++) {
      const gain = hexToOklab(steps[i].hex).L - hexToOklab(steps[i - 1].hex).L;
      if (gain <= minGain) {
        found.push({ ramp: name, from: steps[i - 1], to: steps[i], gain });
        break;
      }
    }
  }
  return found;
}

/** The findings of CL-02 on a lock: one per ramp with a step that does not get lighter. */
export function rampOrderFindings(lock: unknown): Finding[] {
  return badRampSteps(lock).map((step) =>
    lockFinding(
      'CL-02',
      step.gain,
      THRESHOLDS['CL-02'],
      `in the ramp "${step.ramp}", ${step.to.token} (${step.to.hex}) does not get lighter than ${step.from.token} (${step.from.hex}): its lightness changes by ${Number(step.gain.toFixed(4))}; list the tokens of the ramp from dark to light, or change a color`,
    ),
  );
}

/** CL-02: every ramp of the lock gets lighter at every step. Judges the lock, once per project. */
export const rampOrder: Check = {
  id: 'ramp-order',
  rules: ['CL-02'],
  tier: 'A1',
  scope: 'lock',
  run: (input) => rampOrderFindings(input.lock),
};
