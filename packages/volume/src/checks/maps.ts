/**
 * The exact (A1) checks of a volume project's maps (VOL-02, D-13, D-14, D-28), each shipped with the rule it enforces (D-11):
 *
 * - LT-05, `emissive-in-ramp`, judges the style lock once: an emissive token (a color the emissive map is made of) is in no shading ramp, nor is any ramp color so near it
 *   that the derivation would take a shaded pixel for a glow. A ramp is lit and shaded by the scene's light and an emissive color is not, so a token in both would be both.
 * - LT-06, `normal-map-valid`, judges a sheet's normal map with `normalMapIssues` (`@diorama/core/measure`): unit length, z above 0 inside the picture, the neutral normal
 *   outside it, a convention flag and the sheet's size. One finding for each kind of fault, at the first pixel that has it.
 *
 * Pure functions of the input: the same lock or picture gives the same findings, with no clock and no random.
 */

import { LOCK_SHEET, type Check, type CheckInput, type CheckCell, type Finding } from '@diorama/core/checks';
import { alphaPlaneOf, decodeNormal, isEmissiveMatch, normalMapIssues, type NormalMapIssue } from '@diorama/core/measure';
import { MAP_LIMITS } from './thresholds.js';

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A `#rrggbb` color as bytes, or null for anything else (a lock the schema refuses is left to the layout rules). */
function rgbOf(hex: unknown): [number, number, number] | null {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/**
 * The findings of LT-05 on a lock: for each emissive token and each ramp, one finding when the ramp holds the token or a color within the derivation's tolerance of it.
 * The hint names the token, the ramp and the step, and carries the override the lock accepts.
 */
export function emissiveRampFindings(lock: unknown): Finding[] {
  const palette = isRecord(lock) && isRecord(lock.palette) ? lock.palette : null;
  if (palette === null || !isRecord(palette.tokens) || !isRecord(palette.ramps) || !Array.isArray(palette.emissive)) return [];
  const tokens = palette.tokens;
  const findings: Finding[] = [];
  for (const name of new Set(palette.emissive)) {
    if (typeof name !== 'string') continue;
    const glow = rgbOf(tokens[name]);
    if (glow === null) continue;
    for (const [ramp, steps] of Object.entries(palette.ramps)) {
      if (!Array.isArray(steps)) continue;
      const held = steps.filter((step): step is string => {
        if (typeof step !== 'string') return false;
        const color = rgbOf(tokens[step]);
        return step === name || (color !== null && isEmissiveMatch(color, glow));
      });
      if (held.length === 0) continue;
      const says = held.map(step => (step === name ? `"${step}" itself` : `"${step}" (${String(tokens[step])}), within ${MAP_LIMITS.emissiveTolerance} per channel of it,`)).join(' and ');
      findings.push({
        rule: 'LT-05',
        tier: 'A1',
        sheet: LOCK_SHEET,
        cell: 0,
        frame: 0,
        x: 0,
        y: 0,
        measured: held.length,
        threshold: 0,
        hint: `the emissive token "${name}" (${String(tokens[name])}) is in the shading ramp "${ramp}" as ${says}: the scene's light would shade a glow; take it out of the ramp and draw the glow as a flat fill of its own, or give the ramp another color; to accept it, add an override { "target": "${LOCK_SHEET}", "field": "rule:LT-05", "value": true, "reason": "..." } to "overrides"`,
      });
    }
  }
  return findings;
}

/** LT-05: no emissive token is in a shading ramp. Judges the lock, once per project. */
export const emissiveInRamp: Check = {
  id: 'emissive-in-ramp',
  rules: ['LT-05'],
  tier: 'A1',
  scope: 'lock',
  run: input => emissiveRampFindings(input.lock),
};

/** The cell of a sheet that holds an image pixel: the first cell that covers it, or the first cell when none does (a pixel of the padding, or a fault of the whole map). */
function cellAt(cells: readonly CheckCell[], x: number, y: number): CheckCell | undefined {
  return cells.find(cell => x >= cell.x && x < cell.x + cell.width && y >= cell.y && y < cell.y + cell.height) ?? cells[0];
}

/** What a fault measured and the limit it was held to, from the first pixel that has it. */
function measuredOf(issue: NormalMapIssue, normal: ArrayLike<number>, width: number, convention: string | undefined): { measured: number | string; threshold: number | string } {
  const at = (issue.y * width + issue.x) * 4;
  const [r, g, b] = [normal[at], normal[at + 1], normal[at + 2]];
  switch (issue.code) {
    case 'not-unit': {
      const [nx, ny, nz] = decodeNormal(r, g, b);
      return { measured: Number(Math.hypot(nx, ny, nz).toFixed(3)), threshold: `1 within ${MAP_LIMITS.unitTolerance}` };
    }
    case 'z-not-positive':
      return { measured: Number(decodeNormal(r, g, b)[2].toFixed(3)), threshold: `z above ${MAP_LIMITS.zMin}` };
    case 'not-neutral':
      return { measured: `${r},${g},${b}`, threshold: `${MAP_LIMITS.neutral.join(',')} within ${MAP_LIMITS.neutralTolerance} per channel` };
    case 'convention':
      return { measured: convention === undefined ? 'missing' : convention, threshold: 'y-up or y-down' };
    case 'size':
      return { measured: `${normal.length / 4} pixels`, threshold: 'the size of the sheet' };
  }
}

/** The findings of LT-06 on a sheet: none when it has no normal map. */
export function normalMapFindings(input: CheckInput): Finding[] {
  const normal = input.maps?.normal;
  if (normal === undefined) return [];
  const alpha = alphaPlaneOf(input.pixels, 4);
  return normalMapIssues(normal.pixels, alpha, input.width, input.height, normal.convention).flatMap(issue => {
    const cell = cellAt(input.cells, issue.x, issue.y);
    if (cell === undefined) return [];
    const { measured, threshold } = measuredOf(issue, normal.pixels, input.width, normal.convention);
    const scale = input.scale > 0 ? input.scale : 1;
    const finding: Finding = {
      rule: 'LT-06',
      tier: 'A1',
      sheet: input.sheet,
      cell: cell.index,
      frame: cell.frame,
      x: Math.floor((issue.x - cell.x) / scale),
      y: Math.floor((issue.y - cell.y) / scale),
      measured,
      threshold,
      hint: `${issue.message} (${issue.count} pixel${issue.count === 1 ? '' : 's'}); write the map from the sheet's own volume with the normal pass, never by hand`,
    };
    return [finding];
  });
}

/** LT-06: a sheet's normal map is valid. Judges each sheet that has a normal map. */
export const normalMapValid: Check = {
  id: 'normal-map-valid',
  rules: ['LT-06'],
  tier: 'A1',
  scope: 'sheet',
  run: normalMapFindings,
};
