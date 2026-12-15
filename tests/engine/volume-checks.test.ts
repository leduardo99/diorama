/**
 * The first checks of the volume direction (VOL-02, RULE-02, D-11, D-13, D-28): LT-05, an emissive token is outside every shading ramp (a lock check), LT-06, a
 * normal map is valid (a sheet check built on `normalMapIssues`), the threshold table pinned to the rule files, and `deriveEmissive`, which makes the
 * emissive map from the lock's tokens by matching colors. The pictures are made pixel by pixel here, so the test needs no browser: the checks read RGBA and
 * nothing else.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LOCK_SHEET, type CheckInput } from '@diorama/core/checks';
import { EMISSIVE_LIMITS } from '@diorama/core/measure';
import { MAP_LIMITS, VOLUME_THRESHOLDS, emissiveInRamp, normalMapValid, volumeChecks } from '@diorama/volume/checks';
import { parseRule } from '@diorama/schema';
import { deriveEmissive } from '../../apps/cli/render/emissive.js';
import { directions } from '../../apps/cli/direction-registry.js';
import { loadRules } from '../../apps/cli/rules.js';

console.log('🧪 Checking the checks of the volume direction (LT-05, LT-06) ...\n');

// ---------------------------------------------------------------------------------------------
// Test 1: LT-05, the lock check. An emissive token is a color the emissive map is made of, so no shading ramp may hold it (or a color so near it that the
// derivation would take a shaded pixel for a glow).
// ---------------------------------------------------------------------------------------------

/** A lock with a lamp whose glow is the token `glow`; `ramps` and `emissive` are what each test changes. */
const lockOf = (ramps: Record<string, string[]>, emissive: string[] | undefined, extra: Record<string, string> = {}) => ({
  version: 2,
  direction: 'volume',
  palette: {
    tokens: { ink: '#15131a', wood: '#6c4f38', woodDark: '#3a2a20', woodLit: '#a27c5a', glow: '#ffd889', glowDark: '#94601c', glowLit: '#fff2c4', ...extra },
    ramps,
    ...(emissive ? { emissive } : {}),
  },
});

{
  const ramps = { wood: ['woodDark', 'wood', 'woodLit'] };
  assert.deepEqual(emissiveInRamp.run(lockInput(lockOf(ramps, undefined))), [], 'a lock with no emissive token has nothing to judge');
  assert.deepEqual(emissiveInRamp.run(lockInput(lockOf(ramps, ['glow']))), [], 'an emissive token outside every ramp is right');

  const inRamp = emissiveInRamp.run(lockInput(lockOf({ ...ramps, lamp: ['glowDark', 'glow', 'glowLit'] }, ['glow'])));
  assert.equal(inRamp.length, 1, 'an emissive token inside a ramp is one finding');
  const [finding] = inRamp;
  assert.equal(finding.rule, 'LT-05');
  assert.equal(finding.tier, 'A1');
  assert.equal(finding.sheet, LOCK_SHEET, 'a finding about the lock is reported under the sheet style.lock.json');
  assert.equal(finding.cell, 0);
  assert.ok(finding.hint.includes('"glow"') && finding.hint.includes('"lamp"'), `the hint names the token and the ramp: ${finding.hint}`);
  assert.ok(finding.hint.includes('"value": true') && finding.hint.includes(`"target": "${LOCK_SHEET}"`) && finding.hint.includes('rule:LT-05'), 'the hint carries the whole override the lock accepts');
  assert.equal(finding.measured, 1);
  assert.equal(finding.threshold, 0);

  // The same emissive token in two ramps is two findings, one per ramp.
  const twice = emissiveInRamp.run(lockInput(lockOf({ lamp: ['glowDark', 'glow', 'glowLit'], flame: ['glowDark', 'glow'] }, ['glow'])));
  assert.deepEqual(twice.map(entry => entry.hint.match(/"(lamp|flame)"/)?.[1]).sort(), ['flame', 'lamp'], 'one finding for each ramp that holds it');

  // A ramp step within the derivation's tolerance of the emissive color would be taken for a glow where it is drawn: the same finding.
  const near = emissiveInRamp.run(lockInput(lockOf({ lamp: ['glowDark', 'glowTwin', 'glowLit'] }, ['glow'], { glowTwin: '#ffd88b' })));
  assert.equal(near.length, 1, `a ramp color within ${EMISSIVE_LIMITS.tolerance} per channel of an emissive token is a finding`);
  assert.ok(near[0].hint.includes('glowTwin'), 'and names the step');
  const far = emissiveInRamp.run(lockInput(lockOf({ lamp: ['glowDark', 'glowTwin', 'glowLit'] }, ['glow'], { glowTwin: '#ffd88c' })));
  assert.deepEqual(far, [], `a color ${EMISSIVE_LIMITS.tolerance + 1} per channel away is not taken for it: the limit is the derivation's own`);

  // A lock that is not a lock has nothing to judge here: the layout rules say what is wrong with it.
  for (const broken of [null, 'text', 3, {}, { palette: null }, { palette: { tokens: {}, ramps: {}, emissive: ['nobody'] } }, { palette: { tokens: { glow: 'red' }, ramps: { lamp: ['glow'] }, emissive: ['glow'] } }]) {
    assert.deepEqual(emissiveInRamp.run(lockInput(broken)), [], `no finding, and no crash, on ${JSON.stringify(broken)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Test 2: LT-06, the sheet check. Located findings for an invalid normal map, none for a valid one or for a sheet with no map.
// ---------------------------------------------------------------------------------------------

/** The bytes of a normal, `(n * 0.5 + 0.5) * 255`. */
const bytesOf = (nx: number, ny: number, nz: number): [number, number, number] => [nx, ny, nz].map(value => Math.round((value * 0.5 + 0.5) * 255)) as [number, number, number];

/** A `size` by `size` color cell with a disc of `radius` in it, and the normal map of a sphere over it: unit normals, z above 0, neutral outside the disc. */
function sphere(size: number, radius: number): { color: Uint8Array; normal: Uint8Array } {
  const color = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      const inside = Math.hypot(x - c, y - c) <= radius;
      color.set(inside ? [126, 122, 114, 255] : [0, 0, 0, 0], at);
      const sx = (x - c) / (radius + 2);
      const sy = -(y - c) / (radius + 2);
      normal.set(inside ? [...bytesOf(sx, sy, Math.sqrt(1 - sx * sx - sy * sy)), 255] : [128, 128, 255, 255], at);
    }
  }
  return { color, normal };
}

/** A sheet of `cells` cells in a row, each `size` wide, written at `scale`, all holding the same sphere; `edit` changes the normal map. */
function sheetOf(cells: number, size: number, scale: number, edit: (normal: Uint8Array, width: number) => void, convention: string | null = 'y-up') {
  const one = sphere(size, size / 2 - 3);
  const width = size * cells;
  const color = new Uint8Array(width * size * 4);
  const normal = new Uint8Array(width * size * 4);
  for (let cell = 0; cell < cells; cell++) {
    for (let y = 0; y < size; y++) {
      color.set(one.color.subarray(y * size * 4, (y + 1) * size * 4), (y * width + cell * size) * 4);
      normal.set(one.normal.subarray(y * size * 4, (y + 1) * size * 4), (y * width + cell * size) * 4);
    }
  }
  edit(normal, width);
  const input: CheckInput = {
    sheet: 'props/orb',
    width,
    height: size,
    scale,
    pixels: color,
    cells: Array.from({ length: cells }, (_, index) => ({ index, frame: index, x: index * size, y: 0, width: size, height: size })),
    atlas: null,
    lock: null,
    maps: { normal: { pixels: normal, convention: convention ?? undefined } },
  };
  return input;
}

{
  const none = sheetOf(2, 32, 2, () => {});
  const { maps: _maps, ...withoutMaps } = none;
  assert.deepEqual(normalMapValid.run(withoutMaps), [], 'a sheet with no normal map has nothing to judge');
  assert.deepEqual(normalMapValid.run(none), [], 'a map made from a sphere, neutral outside it, is valid');

  // One pixel of the second cell, at (40, 10) of the image, is a vector of length 0.5: the cell, the pixel in art pixels (scale 2) and what was measured.
  const short = sheetOf(2, 32, 2, (normal, width) => normal.set([...bytesOf(0.25, 0.25, 0.35), 255], (10 * width + 40) * 4));
  const found = normalMapValid.run(short);
  assert.equal(found.length, 1, 'one kind of fault is one finding');
  assert.equal(found[0].rule, 'LT-06');
  assert.equal(found[0].tier, 'A1');
  assert.equal(found[0].sheet, 'props/orb');
  assert.deepEqual([found[0].cell, found[0].frame, found[0].x, found[0].y], [1, 1, 4, 5], 'it is located by cell, frame and pixel in art pixels');
  assert.ok(typeof found[0].measured === 'number' && found[0].measured < 0.7 && found[0].measured > 0.4, `the length it measured: ${found[0].measured}`);
  assert.equal(found[0].threshold, `1 within ${MAP_LIMITS.unitTolerance}`);

  // A pixel that faces away (unit length, z below 0) is its own finding, and so is color showing where the map must be neutral.
  const away = normalMapValid.run(sheetOf(1, 32, 1, (normal, width) => normal.set([...bytesOf(0, 0.6, -0.8), 255], (16 * width + 16) * 4)));
  assert.equal(away.length, 1, 'z below 0 is one finding');
  assert.ok(typeof away[0].measured === 'number' && Math.abs(away[0].measured + 0.8) < 0.02, `and it measures z: ${away[0].measured}`);
  assert.equal(away[0].threshold, `z above ${MAP_LIMITS.zMin}`);
  const dirty = normalMapValid.run(sheetOf(1, 32, 1, (normal, width) => normal.set([200, 90, 255, 255], 3 * width * 4)));
  assert.equal(dirty.length, 1, 'a pixel outside the picture that is not the neutral normal is a finding');
  assert.equal(dirty[0].measured, '200,90,255');
  assert.equal(dirty[0].threshold, `${MAP_LIMITS.neutral.join(',')} within ${MAP_LIMITS.neutralTolerance} per channel`);

  // The map says which way its Y runs, or it is refused; and it has the sheet's size.
  assert.equal(normalMapValid.run(sheetOf(1, 32, 1, () => {}, null)).length, 1, 'a map with no convention is a finding');
  assert.deepEqual(normalMapValid.run(sheetOf(1, 32, 1, () => {}, 'y-down')), [], 'y-down is a convention');
  const wrong = sheetOf(1, 32, 1, () => {});
  wrong.maps = { normal: { pixels: new Uint8Array(16 * 16 * 4), convention: 'y-up' } };
  assert.equal(normalMapValid.run(wrong).length, 1, 'a map of another size is one finding, not a crash');
}

// ---------------------------------------------------------------------------------------------
// Test 3: the threshold table is the rule files' (nothing is written in two places and left to drift), and the direction lists the checks.
// ---------------------------------------------------------------------------------------------

{
  const ROOT = resolve('.');
  const rules = loadRules(ROOT).map(loaded => loaded.rule);
  for (const check of volumeChecks) {
    assert.equal(check.tier, 'A1', `${check.id} is an exact check`);
    for (const id of check.rules) {
      const rule = rules.find(candidate => candidate.id === id);
      assert.ok(rule, `${check.id} cites ${id}, which has a file`);
      assert.equal(rule.check, check.id, `${id} names ${check.id} back`);
      assert.equal(rule.tier, 'A1', `${id} is an exact rule`);
      assert.equal(rule.threshold, VOLUME_THRESHOLDS[id].text, `${id}'s threshold in rules/${id}.json is the table's sentence`);
    }
  }
  assert.deepEqual(Object.keys(VOLUME_THRESHOLDS).sort(), ['LT-05', 'LT-06'], 'every rule of the table has a file and every check has an entry');
  assert.equal(emissiveInRamp.scope, 'lock');
  assert.equal(normalMapValid.scope, 'sheet');
  assert.deepEqual(directions.volume.checks.map(check => check.id), ['pillow-shading', 'emissive-in-ramp', 'normal-map-valid'], 'the volume entry lists the heuristic checks and the map checks');
  assert.equal(MAP_LIMITS.unitTolerance, 0.02);
  for (const id of ['LT-05', 'LT-06']) {
    const rule = parseRule(readFileSync(resolve(ROOT, `rules/${id}.json`), 'utf8'));
    assert.ok(rule.ok, `${id} is a rule file the schema reads`);
    assert.deepEqual(rule.value.direction, ['volume']);
  }
}

// ---------------------------------------------------------------------------------------------
// Test 4: deriveEmissive. A pixel whose color is within the tolerance of an emissive token keeps its color and alpha; every other pixel is transparent black.
// ---------------------------------------------------------------------------------------------

{
  const tolerance = EMISSIVE_LIMITS.tolerance;
  // Five pixels: the token exactly, one `tolerance` off in one channel, one `tolerance + 1` off, a half-covered pixel of the token, an invisible pixel of the token's color.
  const rgba = new Uint8Array([
    255, 216, 137, 255,
    255, 216 + tolerance, 137, 255,
    255, 216 + tolerance + 1, 137, 255,
    255, 216, 137, 128,
    255, 216, 137, 0,
  ]);
  const out = deriveEmissive(rgba, 5, 1, ['#ffd889']);
  assert.equal(out.length, rgba.length);
  assert.deepEqual([...out.subarray(0, 4)], [255, 216, 137, 255], 'the token itself is kept');
  assert.deepEqual([...out.subarray(4, 8)], [255, 216 + tolerance, 137, 255], `${tolerance} per channel off is kept, with its own color`);
  assert.deepEqual([...out.subarray(8, 12)], [0, 0, 0, 0], `${tolerance + 1} per channel off is dropped: an antialiased edge is not a glow`);
  assert.deepEqual([...out.subarray(12, 16)], [255, 216, 137, 115], 'a half-covered pixel of the token keeps its color and its alpha faded to 0 at the floor (128 of 255 is 115)');
  assert.deepEqual([...out.subarray(16, 20)], [0, 0, 0, 0], 'a pixel that is not drawn emits nothing');
  assert.deepEqual([...deriveEmissive(rgba, 5, 1, [])].filter(value => value !== 0), [], 'no emissive token, no emissive pixel');
  assert.deepEqual([...deriveEmissive(rgba, 5, 1, ['#ffd889'])], [...deriveEmissive(rgba, 5, 1, ['#ffd889'])], 'the same picture gives the same map');
  assert.throws(() => deriveEmissive(rgba, 4, 2, ['#ffd889']), /pixels/, 'a size that is not the picture\'s is refused');
  assert.throws(() => deriveEmissive(rgba, 5, 1, ['gold']), /#rrggbb/, 'a color that is not a hex is refused with a message');
}

console.log('✨ volume checks passed.\n');

/** A check input holding only a lock, as the runner gives a lock check. */
function lockInput(lock: unknown): CheckInput {
  return { sheet: LOCK_SHEET, width: 0, height: 0, scale: 1, pixels: new Uint8Array(0), cells: [], atlas: null, lock };
}
