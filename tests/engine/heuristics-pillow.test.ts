/**
 * The heuristic (A2) machinery on volume, proved on LT-02, pillow shading (CHK-03, RULE-02, D-08, D-34, D-39): the measure core on RGBA
 * (`@diorama/core/measure`), the check (`@diorama/core/heuristics`), the threshold table pinned to the rule file, and what `check` does with an
 * A2 finding (a warning, accepted by an override with a reason, failing when promoted or under --strict). The pictures are drawn here pixel
 * by pixel, so the test needs no browser: the check reads RGBA and nothing else.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CheckInput } from '@diorama/core/checks';
import { HEURISTIC_THRESHOLDS, PILLOW_LIMITS, heuristicChecks, isPillow, lightAxisOf, pillowFindings, type PillowMeasure } from '@diorama/core/heuristics';
import { alphaMask, connectedRegions, cropRgba, distanceToEdge, fitPlane, fitRadial, lightnessOf, pearson } from '@diorama/core/measure';
import { hexToOklab, rgbToOklab } from '@diorama/core/color';
import { parseRule } from '@diorama/schema';
import { isPromoted, matchOverrides, verdictOf } from '../../apps/cli/checks.js';
import { loadRules } from '../../apps/cli/rules.js';

console.log('🧪 Checking the heuristic checks on volume (LT-02) ...\n');

// ---------------------------------------------------------------------------------------------
// Pictures: a disc on an RGBA cell, an ink ring at its edge, and a fill chosen by the test.
// ---------------------------------------------------------------------------------------------

type Rgb = readonly [number, number, number];
const INK: Rgb = [21, 19, 26];
const DARK: Rgb = [69, 66, 62];
const BASE: Rgb = [126, 122, 114];
const LIT: Rgb = [184, 180, 172];

/** A `size` by `size` RGBA cell holding a disc of `radius` at its middle: pixels inside are opaque, and `fill(dx, dy, distanceToEdge)` gives each its color. */
function disc(size: number, radius: number, fill: (dx: number, dy: number, edge: number) => Rgb): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - c, y - c);
      if (r > radius) continue;
      const edge = radius - r;
      const [R, G, B] = edge < 2 ? INK : fill(x - c, y - c, edge);
      pixels.set([R, G, B, 255], (y * size + x) * 4);
    }
  }
  return pixels;
}

/** The pixels of a cell at a whole-number scale: each pixel written `scale` times across and down, as the exporter writes a sheet at scale 2. */
function scaled(pixels: Uint8Array, size: number, scale: number): Uint8Array {
  const out = new Uint8Array(size * scale * size * scale * 4);
  for (let y = 0; y < size * scale; y++) for (let x = 0; x < size * scale; x++) out.set(pixels.subarray((Math.floor(y / scale) * size + Math.floor(x / scale)) * 4, (Math.floor(y / scale) * size + Math.floor(x / scale)) * 4 + 4), (y * size * scale + x) * 4);
  return out;
}

const LOCK = { version: 2, direction: 'volume', light: { direction: 'nw' } };

function inputOf(pixels: Uint8Array, size: number, over: Partial<CheckInput> = {}): CheckInput {
  return { sheet: 'props/ball', width: size, height: size, scale: 1, pixels, cells: [{ index: 0, frame: 0, x: 0, y: 0, width: size, height: size }], atlas: null, lock: LOCK, ...over };
}

// The pillow: lighter the farther from the edge, in three rings. The lit form: three steps chosen by the side facing the lock's north-west light.
const pillow = disc(48, 22, (_dx, _dy, edge) => (edge < 8 ? DARK : edge < 14 ? BASE : LIT));
const lit = disc(48, 22, (dx, dy) => {
  const along = (dx * -Math.SQRT1_2 + dy * -Math.SQRT1_2) / 22;
  return along > 0.3 ? LIT : along > -0.3 ? BASE : DARK;
});

// Test 1: a pillow-shaded disc gives one LT-02 A2 finding with its evidence; the same disc lit from the lock's light gives none.
{
  const found = pillowFindings(inputOf(pillow, 48));
  assert.equal(found.length, 1, 'the pillow disc has one finding');
  const [finding] = found;
  assert.equal(finding.rule, 'LT-02');
  assert.equal(finding.tier, 'A2', 'a heuristic finding is A2');
  assert.equal(finding.sheet, 'props/ball');
  assert.equal(finding.cell, 0);
  assert.deepEqual([finding.x, finding.y], [24, 24], 'it is located at the middle of the shape, in art pixels from the cell');
  assert.match(String(finding.measured), /^edge 0\.\d\d, light \d\.\d\d \(radial R2 0\.\d\d, plane R2 0\.\d\d, \d+ px, 3 tones\)$/, 'the evidence is the correlations, the fits, the area and the tones');
  assert.equal(finding.threshold, HEURISTIC_THRESHOLDS['LT-02'].text, 'and the limits it was held to');
  assert.ok(finding.hint.length > 0);
  assert.deepEqual(pillowFindings(inputOf(lit, 48)), [], 'the same disc shaded in 3 steps from the lock\'s light has none');
  assert.deepEqual(pillowFindings(inputOf(pillow, 48)), found, 'the same picture gives the same findings');

  // A sheet written at scale 2 is the same defect, found at the same art pixel, and the area is counted in art pixels.
  const twice = pillowFindings(inputOf(scaled(pillow, 48, 2), 96, { scale: 2 }));
  assert.equal(twice.length, 1, 'the pillow disc written at scale 2 has one finding');
  assert.deepEqual([twice[0].x, twice[0].y], [24, 24], 'at the same art pixel');

  // Whichever side the light is on, a lit form is not a pillow: the check reads the lock's light.
  assert.deepEqual(pillowFindings(inputOf(lit, 48, { lock: { light: { direction: 'se' } } })), [], 'a lit form is not a pillow with the light on the other side either (light follows it, in the other sign)');
  const litSw = disc(48, 22, (dx, dy) => {
    const along = (dx * -Math.SQRT1_2 + dy * Math.SQRT1_2) / 22;
    return along > 0.3 ? LIT : along > -0.3 ? BASE : DARK;
  });
  assert.deepEqual(pillowFindings(inputOf(litSw, 48, { lock: null })), [], 'a lock without a light reads the default side, south-west');
  assert.deepEqual(pillowFindings(inputOf(litSw, 48, { lock: { light: { direction: 'sw' } } })), pillowFindings(inputOf(litSw, 48, { lock: null })), 'the default is the same as naming sw');

  // Too little to measure is skipped: fewer than 64 interior art pixels, fewer than 3 tones (a flat fill, two tones), a soft shadow under the alpha cutoff.
  assert.deepEqual(pillowFindings(inputOf(disc(24, 9, (_dx, _dy, edge) => (edge < 4 ? DARK : LIT)), 24)), [], 'a small disc has under 64 interior pixels');
  assert.deepEqual(pillowFindings(inputOf(disc(48, 22, () => BASE), 48)), [], 'a flat disc has one tone');
  assert.deepEqual(pillowFindings(inputOf(disc(48, 22, (_dx, _dy, edge) => (edge < 9 ? DARK : LIT)), 48)), [], 'a disc of two tones has no shading to measure');
  const shadow = pillow.slice();
  for (let i = 3; i < shadow.length; i += 4) if (shadow[i] > 0) shadow[i] = 100;
  assert.deepEqual(pillowFindings(inputOf(shadow, 48)), [], 'pixels under the alpha cutoff are not a shape (a soft contact shadow)');
  assert.deepEqual(pillowFindings(inputOf(new Uint8Array(48 * 48 * 4), 48)), [], 'an empty cell has nothing');

  // Effects and interface art are lit from within or not lit by the scene: left out by the role of the atlas.
  for (const role of ['vfx', 'ui']) assert.deepEqual(pillowFindings(inputOf(pillow, 48, { atlas: { meta: { data: { role } } } })), [], `a ${role} sheet is left out`);
  assert.equal(pillowFindings(inputOf(pillow, 48, { atlas: { meta: { data: { role: 'prop' } } } })).length, 1, 'a prop is not');

  // Each cell of a sheet is judged, and a finding names its cell and its frame.
  const strip = new Uint8Array(96 * 48 * 4);
  for (let y = 0; y < 48; y++) strip.set(pillow.subarray(y * 48 * 4, (y + 1) * 48 * 4), (y * 96 + 48) * 4);
  const cells = [{ index: 0, frame: 0, x: 0, y: 0, width: 48, height: 48 }, { index: 1, frame: 1, x: 48, y: 0, width: 48, height: 48 }];
  const second = pillowFindings({ ...inputOf(strip, 96), width: 96, height: 48, cells });
  assert.deepEqual(second.map(f => [f.cell, f.frame]), [[1, 1]], 'the pillow is in the second cell of the strip');
}

// The limits are strict, like every check: a value equal to its limit passes.
{
  const base: PillowMeasure = { interior: 100, tones: 3, edgeCorrelation: 0.9, lightCorrelation: 0, radialR2: 0.8, planeR2: 0.1 };
  assert.equal(isPillow(base), true);
  assert.equal(isPillow({ ...base, edgeCorrelation: PILLOW_LIMITS.edgeCorrelationMin }), false, 'an edge correlation equal to its limit passes');
  assert.equal(isPillow({ ...base, lightCorrelation: PILLOW_LIMITS.lightCorrelationMax }), false, 'a light correlation equal to its limit passes');
  assert.equal(isPillow({ ...base, lightCorrelation: -PILLOW_LIMITS.lightCorrelationMax }), false, 'in either sign');
  assert.equal(isPillow({ ...base, radialR2: 0.49 }), false, 'a radial fit under its limit passes');
  assert.equal(isPillow({ ...base, radialR2: 0.6, planeR2: 0.7 }), false, 'a plane that fits better than the radial passes');
}

// The light axis: a compass direction, a vector's first two numbers, or the default side (south-west).
{
  const near = (a: readonly [number, number], b: readonly [number, number]) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9, `${a} is ${b}`);
  near(lightAxisOf({ light: { direction: 'e' } }), [1, 0]);
  near(lightAxisOf({ light: { direction: 's' } }), [0, 1]);
  near(lightAxisOf({ light: { direction: 'ne' } }), [Math.SQRT1_2, -Math.SQRT1_2]);
  near(lightAxisOf({ light: { vector: [3, 4, 5] } }), [0.6, 0.8]);
  near(lightAxisOf({ light: { vector: [0, 0, 1] } }), [-Math.SQRT1_2, Math.SQRT1_2]);
  near(lightAxisOf({ light: { direction: 'nw' } }), [-Math.SQRT1_2, -Math.SQRT1_2]);
  near(lightAxisOf({ light: { direction: 'toString' } }), [-Math.SQRT1_2, Math.SQRT1_2]);
  near(lightAxisOf('not a lock'), [-Math.SQRT1_2, Math.SQRT1_2]);
}

// ---------------------------------------------------------------------------------------------
// The measure core: what every later heuristic check builds on.
// ---------------------------------------------------------------------------------------------

{
  // Alpha mask and crop: a 4x3 image with two opaque pixels.
  const data = new Uint8Array(4 * 3 * 4);
  data.set([1, 2, 3, 255], (1 * 4 + 1) * 4);
  data.set([1, 2, 3, 127], (1 * 4 + 2) * 4);
  data.set([1, 2, 3, 128], (2 * 4 + 3) * 4);
  assert.deepEqual([...alphaMask({ data, width: 4, height: 3 })], [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1], 'the mask holds the pixels at the cutoff or above');
  assert.deepEqual([...alphaMask({ data, width: 4, height: 3 }, 200)], [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0], 'and the cutoff is a parameter');
  const crop = cropRgba(data, 4, 1, 1, 2, 2);
  assert.deepEqual([crop.width, crop.height, crop.data.length], [2, 2, 16]);
  assert.deepEqual([...crop.data.subarray(0, 4)], [1, 2, 3, 255], 'a crop starts at its corner');

  // The distance transform: a 7x7 block has 1 on its edge, 2 inside that, and 4 at its middle; a block cut by the window's border has an edge there.
  const block = new Uint8Array(49).fill(1);
  const d = distanceToEdge(block, 7, 7);
  assert.equal(d[0], 1, 'a corner is on the edge');
  assert.equal(d[3 * 7 + 3], 4, 'the middle of a 7x7 block is 4 from the outside of the window');
  assert.equal(d[1 * 7 + 3], 2);
  const hole = new Uint8Array(49).fill(1);
  hole[3 * 7 + 3] = 0;
  assert.equal(distanceToEdge(hole, 7, 7)[3 * 7 + 4], 1, 'a pixel next to a hole is on an edge');
  assert.equal(distanceToEdge(hole, 7, 7)[3 * 7 + 3], 0, 'and the hole is 0');
  const wide = new Uint8Array(81).fill(1);
  wide[4 * 9 + 4] = 0;
  assert.ok(Math.abs(distanceToEdge(wide, 9, 9)[5 * 9 + 5] - 4 / 3) < 1e-6, 'a diagonal step costs 4/3 of a pixel by the 3-4 chamfer');

  // Regions: two blocks and a lone pixel, 4-connected (a diagonal neighbour is another region).
  const m = new Uint8Array(6 * 4);
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [4, 2], [5, 2], [5, 3], [3, 3]]) m[y * 6 + x] = 1;
  const regions = connectedRegions(m, 6, 4);
  assert.deepEqual(regions.sizes, [3, 3, 1], 'three regions in scan order; (3,3) touches (4,2) only at a corner');
  assert.equal(regions.label[3 * 6 + 3], 3);
  assert.equal(regions.label[2 * 6 + 2], 0, 'a pixel outside the mask is 0');

  // Lightness: black and white, and the same value the hex helper gives.
  assert.ok(Math.abs(lightnessOf(0, 0, 0)) < 1e-9, 'black is 0');
  assert.ok(Math.abs(lightnessOf(255, 255, 255) - 1) < 1e-6, 'white is 1');
  assert.deepEqual(rgbToOklab(126, 122, 114), hexToOklab('#7e7a72'), 'rgbToOklab is what hexToOklab computes');

  // Correlation and fits.
  assert.equal(pearson([1, 2, 3, 4], [2, 4, 6, 8]), 1);
  assert.equal(pearson([1, 2, 3, 4], [8, 6, 4, 2]), -1);
  assert.equal(pearson([1, 2, 3], [5, 5, 5]), 0, 'a series that does not vary correlates with nothing');
  assert.equal(pearson([], []), 0);
  const xs: number[] = [];
  const ys: number[] = [];
  const planar: number[] = [];
  const radial: number[] = [];
  for (let y = -5; y <= 5; y++) {
    for (let x = -5; x <= 5; x++) {
      xs.push(x);
      ys.push(y);
      planar.push(0.5 + 0.02 * x - 0.03 * y);
      radial.push(0.9 - 0.05 * Math.hypot(x, y));
    }
  }
  const plane = fitPlane(xs, ys, planar);
  assert.ok(Math.abs(plane.ax - 0.02) < 1e-9 && Math.abs(plane.ay + 0.03) < 1e-9 && Math.abs(plane.c - 0.5) < 1e-9 && plane.r2 > 0.999999, 'a plane is recovered exactly');
  assert.ok(fitPlane(xs, ys, radial).r2 < 1e-9, 'a plane explains none of a radial field about the middle');
  const rad = fitRadial(xs, ys, radial, 0, 0);
  assert.ok(Math.abs(rad.slope + 0.05) < 1e-9 && Math.abs(rad.intercept - 0.9) < 1e-9 && rad.r2 > 0.999999, 'a radial field is recovered exactly');
  assert.ok(fitRadial(xs, ys, planar, 0, 0).r2 < 1e-9, 'a radial fit explains none of a plane');
  assert.equal(fitPlane(xs, ys, planar.map(() => 1)).r2, 0, 'a field that does not vary is explained by nothing');
  assert.equal(fitPlane([0, 1, 2], [0, 0, 0], [0, 1, 2]).ax, 1, 'points on a line give the plane along it');
}

// ---------------------------------------------------------------------------------------------
// Test 4: the threshold table is the rule files' (nothing is written in two places and left to drift).
// ---------------------------------------------------------------------------------------------

{
  const ROOT = resolve('.');
  const rules = loadRules(ROOT).map(loaded => loaded.rule);
  const heuristicIds = new Set(heuristicChecks.map(check => check.id));
  const named = rules.filter(rule => rule.check !== null && heuristicIds.has(rule.check));
  assert.ok(named.length > 0, 'a rule names a heuristic check');
  for (const rule of named) {
    assert.ok(HEURISTIC_THRESHOLDS[rule.id], `${rule.id} names a heuristic check and has an entry in HEURISTIC_THRESHOLDS`);
    assert.equal(rule.threshold, HEURISTIC_THRESHOLDS[rule.id].text, `${rule.id}'s threshold in rules/${rule.id}.json is the table's sentence`);
    assert.equal(rule.tier, 'A2', `${rule.id} is a heuristic (A2) rule`);
  }
  for (const id of Object.keys(HEURISTIC_THRESHOLDS)) assert.ok(named.some(rule => rule.id === id), `${id} is in the table and a rule that names a heuristic check has that id`);
  for (const check of heuristicChecks) {
    assert.equal(check.tier, 'A2', `${check.id} is a heuristic check`);
    assert.equal(check.scope, 'sheet');
    for (const id of check.rules) assert.ok(rules.some(rule => rule.id === id && rule.check === check.id), `${check.id} cites ${id}, which names it back`);
  }

  // LT-02 as committed: a heuristic rule at warn, which names the volume direction.
  const lt02 = parseRule(readFileSync(resolve(ROOT, 'rules/LT-02.json'), 'utf8')).value;
  assert.ok(lt02, 'rules/LT-02.json fits the schema');
  assert.equal(lt02.check, 'pillow-shading');
  assert.equal(lt02.promotion?.volume.status, 'warn', 'LT-02 ships at warn: its promotion is decided once the calibration set has measured it');
  assert.deepEqual(lt02.direction, ['volume']);
  assert.ok(lt02.sources.length >= 1 && lt02.sources.every(source => source.accessed === '2026-12-14'), 'LT-02 cites the pages it was written from, with the day they were read');
}

// ---------------------------------------------------------------------------------------------
// Test 5: what `check` does with an A2 finding.
// ---------------------------------------------------------------------------------------------

{
  const [finding] = pillowFindings(inputOf(pillow, 48));
  const warn = { promotion: { volume: { status: 'warn' as const } } };
  const promoted = { promotion: { volume: { status: 'promoted' as const, precision: 0.95, recall: 0.9, approvedBy: 'the maintainer' } } };
  assert.equal(isPromoted(promoted, 'volume'), true);
  assert.equal(isPromoted(warn, 'volume'), false);
  assert.equal(isPromoted({}, 'volume'), false, 'a rule with no promotion is not promoted');
  assert.equal(isPromoted(undefined, 'volume'), false, 'a finding that cites a rule no file holds is not promoted');

  assert.equal(verdictOf(finding, warn, 'volume', false), 'warn', 'at warn an A2 finding is a warning');
  assert.equal(verdictOf(finding, undefined, 'volume', false), 'warn');
  assert.equal(verdictOf(finding, promoted, 'volume', false), 'fail', 'promoted for the direction, it fails like an A1 finding');
  assert.equal(verdictOf(finding, warn, 'volume', true), 'fail', 'under --strict an open A2 warning fails');
  assert.equal(verdictOf({ ...finding, tier: 'A1' }, warn, 'volume', false), 'fail', 'an A1 finding always fails');

  // An override with a reason moves the finding to the deviations, listed apart; --strict then has nothing open to fail on. A blank reason accepts nothing.
  const override = (reason: string) => ({ ...LOCK, overrides: [{ target: 'props/*', field: 'rule:LT-02', reason }] });
  const accepted = matchOverrides([finding], override('The round is a deliberate stylized gem.'));
  assert.deepEqual(accepted.open, []);
  assert.equal(accepted.deviations[0].override?.reason, 'The round is a deliberate stylized gem.');
  assert.equal(matchOverrides([finding], override('   ')).open.length, 1, 'a blank reason accepts nothing');
  assert.equal(matchOverrides([finding], { ...LOCK, overrides: [{ target: 'props/*', field: 'outline', reason: 'x' }] }).open.length, 1, 'an override of another field exempts no rule');
  assert.equal(matchOverrides([finding], { ...LOCK, overrides: [{ target: 'tiles/*', field: 'rule:LT-02', reason: 'x' }] }).open.length, 1, 'and one for another sheet does not reach this one');
}

console.log('✨ heuristic checks passed.\n');
