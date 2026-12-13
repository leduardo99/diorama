/**
 * CL-04, near-duplicate colors (CHK-02, D-05): no two tokens of the lock are closer than `THRESHOLDS['CL-04']` in OKLab. Two colors a
 * viewer cannot tell apart spend a palette slot for nothing and make a sheet look as if it used one color twice. Every pair of tokens is
 * compared, in the order the lock lists them, whether or not they sit side by side in a ramp. This is a check of the lock, run once per
 * project; the palette import calls the same function (`nearDuplicateFindings`) for the notes of its proposal.
 */

import { hexToOklab, oklabDistance } from '@diorama/core/color';
import type { Check, Finding } from '@diorama/core/checks';
import { tokensOfLock, hexOfKey } from './grid.js';
import { lockFinding } from './lock-finding.js';
import { THRESHOLDS } from './thresholds.js';

/** A pair of tokens closer than the threshold. */
export interface NearPair {
  a: { token: string; hex: string };
  b: { token: string; hex: string };
  distance: number;
}

/** Every pair of tokens of a lock closer than `limit` (the threshold of CL-04 unless a test asks for another), first token first, in lock order. A pair at the limit is not near. */
export function nearPairs(lock: unknown, limit: number = THRESHOLDS['CL-04']): NearPair[] {
  const tokens = [...tokensOfLock(lock)].map(([token, key]) => ({ token, hex: hexOfKey(key), lab: hexToOklab(hexOfKey(key)) }));
  const found: NearPair[] = [];
  for (let i = 0; i < tokens.length; i++) {
    for (let j = i + 1; j < tokens.length; j++) {
      const distance = oklabDistance(tokens[i].lab, tokens[j].lab);
      if (distance < limit) found.push({ a: { token: tokens[i].token, hex: tokens[i].hex }, b: { token: tokens[j].token, hex: tokens[j].hex }, distance });
    }
  }
  return found;
}

/** The findings of CL-04 on a lock: one per pair of tokens too close to tell apart. */
export function nearDuplicateFindings(lock: unknown): Finding[] {
  return nearPairs(lock).map((pair) =>
    lockFinding(
      'CL-04',
      pair.distance,
      THRESHOLDS['CL-04'],
      `${pair.a.token} (${pair.a.hex}) and ${pair.b.token} (${pair.b.hex}) are ${pair.distance.toFixed(4)} apart in OKLab, under ${THRESHOLDS['CL-04']}: a viewer could not tell them apart; drop one, or move one so the two read as two colors`,
    ),
  );
}

/** CL-04: no two tokens of the lock are too close to tell apart. Judges the lock, once per project. */
export const nearDuplicates: Check = {
  id: 'near-duplicates',
  rules: ['CL-04'],
  tier: 'A1',
  scope: 'lock',
  run: (input) => nearDuplicateFindings(input.lock),
};
