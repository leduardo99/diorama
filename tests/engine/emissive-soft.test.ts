/**
 * The emissive map of a soft glow (VOL-02, D-28): a halo drawn as a gradient of an emissive token at low alpha reads back from a canvas with its color rounded, because
 * a canvas keeps a translucent pixel premultiplied in 8 bits. The derivation must follow the glow as it was drawn: its alpha falls without holes, down to where the
 * color says nothing any more, and a color that is not the token does not light up at the same alphas. The canvas is imitated in node (premultiply and round, then
 * read back straight, as `getImageData` does), so no browser runs. Run alone with `npx tsx tests/engine/emissive-soft.test.ts`.
 */

import assert from 'node:assert/strict';
import { EMISSIVE_LIMITS, emissiveToleranceAt, isEmissiveMatch } from '@diorama/core/measure';
import { deriveEmissive, emissiveAlpha as fadedAlpha } from '../../apps/cli/render/emissive.js';

console.log('🧪 Checking the emissive map of a soft glow ...\n');

const GLOW = [255, 200, 87] as const;
const HEX = '#ffc857';

/** A pixel of `color` at `alpha` (0 to 1) as a canvas reads it back: premultiplied and rounded to bytes, then un-premultiplied. */
function readBack(color: readonly number[], alpha: number): [number, number, number, number] {
  const a = Math.round(alpha * 255);
  if (a === 0) return [0, 0, 0, 0];
  const premultiplied = color.map((c) => Math.round((c * alpha * 255) / 255));
  const straight = premultiplied.map((p) => Math.min(255, Math.round((p * 255) / a)));
  return [straight[0], straight[1], straight[2], a];
}

/** A radial gradient of one color, from alpha 0.5 in the middle to 0 at the edge, one row of `size` pixels from the middle outwards. */
function gradient(color: readonly number[], size = 400): Uint8Array {
  const out = new Uint8Array(size * 4);
  for (let x = 0; x < size; x++) out.set(readBack(color, 0.5 * (1 - x / size)), x * 4);
  return out;
}

const emissiveAlpha = (rgba: Uint8Array, size: number, token = HEX) => {
  const map = deriveEmissive(rgba, size, 1, [token]);
  return Array.from({ length: size }, (_, x) => map[x * 4 + 3]);
};

// The tolerance grows as the alpha falls, is exact when opaque, and is none under the floor.
assert.equal(emissiveToleranceAt(255), EMISSIVE_LIMITS.tolerance, 'an opaque pixel keeps the exact match');
assert.equal(emissiveToleranceAt(EMISSIVE_LIMITS.minAlpha - 1), -1, 'under the alpha floor nothing matches');
for (let a = EMISSIVE_LIMITS.minAlpha + 1; a < 255; a++) assert.ok(emissiveToleranceAt(a) <= emissiveToleranceAt(a - 1), `the tolerance never grows with the alpha (${a})`);
assert.ok(emissiveToleranceAt(EMISSIVE_LIMITS.minAlpha) <= 14, 'and is 14 at the floor at most');
assert.ok(!isEmissiveMatch([255, 200, 90], GLOW), 'an opaque pixel 3 steps off the token is not it (the exact match)');
assert.ok(isEmissiveMatch([255, 200, 90], GLOW, 128), 'a half-transparent pixel 3 steps off is');

// The glow: its alpha falls without holes, as drawn, and reaches zero continuously at the floor: no disc with an edge.
{
  const size = 400;
  const drawn = gradient(GLOW, size);
  const alphas = emissiveAlpha(drawn, size);
  let holes = 0;
  let last = 0;
  for (let x = 0; x < size; x++) {
    const a = drawn[x * 4 + 3];
    if (a > EMISSIVE_LIMITS.minAlpha) {
      if (alphas[x] !== fadedAlpha(a)) holes++;
      last = x;
    } else assert.equal(alphas[x], 0, `at or below the alpha floor a pixel is not emissive (x ${x}, alpha ${a})`);
  }
  assert.equal(holes, 0, 'every pixel of the glow above the alpha floor is in the emissive map, with the faded alpha: no holes');
  assert.ok(last > size * 0.8, `the glow reaches out to alpha ${EMISSIVE_LIMITS.minAlpha} of 255 (x ${last} of ${size})`);
  // The fall is monotonic from the middle out, and no step between neighbours is more than a few levels, the outer one included.
  let biggest = 0;
  for (let x = 1; x < size; x++) {
    assert.ok(alphas[x] <= alphas[x - 1], `the emissive alpha never grows going out (x ${x}: ${alphas[x - 1]} then ${alphas[x]})`);
    biggest = Math.max(biggest, alphas[x - 1] - alphas[x]);
  }
  assert.ok(biggest <= 3, `no step above 3 levels between neighbours, down to zero (the biggest is ${biggest})`);
  const outer = alphas.slice(last - 3, last + 2);
  assert.ok(outer[0] <= 4 && outer[outer.length - 1] === 0, `the outer edge ends in 0 from a few levels, not from a disc (${outer.join(', ')})`);
  console.log(`✔ a glow of alpha 0.5 to 0: no holes, emissive alpha falls to 0 at the floor (outer edge ${outer.join(', ')}, biggest step ${biggest}), nothing at ${EMISSIVE_LIMITS.minAlpha} or under`);

  // The ends of the curve: zero at the floor, an opaque pixel unchanged, monotonic between.
  assert.equal(fadedAlpha(EMISSIVE_LIMITS.minAlpha), 0, 'zero at the floor');
  assert.equal(fadedAlpha(255), 255, 'an opaque pixel is unchanged');
  for (let a = EMISSIVE_LIMITS.minAlpha + 1; a <= 255; a++) assert.ok(fadedAlpha(a) >= fadedAlpha(a - 1) && fadedAlpha(a) - fadedAlpha(a - 1) <= 2, `the fall is monotonic and smooth (${a})`);

  // The same glow with the exact match only (what the derivation did before): the number of its holes, to show what the test is for.
  let before = 0;
  for (let x = 0; x < size; x++) {
    const a = drawn[x * 4 + 3];
    if (a >= EMISSIVE_LIMITS.minAlpha && !(Math.abs(drawn[x * 4] - GLOW[0]) <= 2 && Math.abs(drawn[x * 4 + 1] - GLOW[1]) <= 2 && Math.abs(drawn[x * 4 + 2] - GLOW[2]) <= 2)) before++;
  }
  assert.ok(before > 40, `with the tolerance of an opaque pixel the same glow has holes (${before} pixels do not match)`);
}

// A color that is not the token does not light up at the same alphas, beyond what the rounding allows: a color D steps from the token on a channel reads back as
// the token only where the tolerance of that alpha is at least half of D (the read-back is off by about as much as the match allows), so nothing lights at an alpha
// whose tolerance is under D / 2, and a color 27 or more steps away never lights, at any alpha.
{
  const size = 400;
  const floorGap = 2 * emissiveToleranceAt(EMISSIVE_LIMITS.minAlpha);
  const report: string[] = [];
  for (const distance of [5, 10, 15, 20, 25, 27, 30, 40, 80]) {
    const color = [255, 200 - distance, 87];
    const drawn = gradient(color, size);
    const lit = emissiveAlpha(drawn, size);
    const alphasLit = lit.flatMap((a, x) => (a > 0 ? [drawn[x * 4 + 3]] : []));
    for (const a of alphasLit) assert.ok(2 * emissiveToleranceAt(a) >= distance, `a color ${distance} off lit at alpha ${a}, where the tolerance is ${emissiveToleranceAt(a)}`);
    if (distance > floorGap) assert.equal(alphasLit.length, 0, `a color ${distance} steps off never glows (${alphasLit.length} pixels lit)`);
    report.push(`${distance}: ${alphasLit.length ? `${alphasLit.length} px, alpha ${Math.min(...alphasLit)} to ${Math.max(...alphasLit)}` : 'none'}`);
  }
  for (const [name, other] of [['another hue', [90, 200, 87]], ['white', [255, 255, 255]], ['black', [0, 0, 0]]] as const) {
    const lit = emissiveAlpha(gradient(other, size), size).filter((a) => a > 0).length;
    assert.equal(lit, 0, `${name}: drawn at the same alphas it does not glow (${lit} pixels lit)`);
  }
  console.log(`✔ a neighbour of the token drawn at the same alphas, by distance on a channel: ${report.join('; ')}`);
}

// An opaque pixel keeps the exact match: no other token starts to glow by coincidence.
{
  const near = new Uint8Array([255, 200, 90, 255, 255, 200, 89, 255, 250, 200, 87, 255]);
  const map = deriveEmissive(near, 3, 1, [HEX]);
  assert.deepEqual([map[3], map[7], map[11]], [0, 255, 0], 'opaque: 3 off no, 2 off yes (its alpha unchanged), 5 off no');
}

console.log('\n✨ soft glow emissive tests passed.\n');
