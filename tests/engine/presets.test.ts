/**
 * The size presets of a pixel project (D-04, D-35): `templates/presets/<id>.json`, each a complete style lock named by measure. Each
 * one reads through the lock schema, keeps every ramp strictly increasing in OKLab lightness, holds no two colors a viewer could not
 * tell apart, and says nothing about a kind of game. Run alone with `npx tsx tests/engine/presets.test.ts`.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { hexToOklab, oklabDistance } from '@diorama/core';
import { parseStyleLock } from '@diorama/schema';
import { NEAR_DUPLICATE } from '../../apps/cli/palette-import.js';

console.log('🧪 Checking the pixel presets ...\n');

const DIR = resolve('templates', 'presets');

/** Each preset by measure: the character's height in pixels, how many colors its palette keeps, the scale a game shows it at. */
const EXPECTED: Record<string, { size: number; colors: number; displayScale: number }> = {
  'pixel-16': { size: 16, colors: 16, displayScale: 4 },
  'pixel-32': { size: 32, colors: 32, displayScale: 3 },
  'pixel-48': { size: 48, colors: 32, displayScale: 2 },
};

// Test 2: the OKLab conversion is exact where it can be checked by hand.
const white = hexToOklab('#ffffff');
const black = hexToOklab('#000000');
assert.ok(Math.abs(white.L - 1) < 1e-6, `white is lightness 1, got ${white.L}`);
assert.ok(Math.abs(white.a) < 1e-4 && Math.abs(white.b) < 1e-4, 'white has no chroma');
assert.ok(Math.abs(black.L) < 1e-6, `black is lightness 0, got ${black.L}`);
assert.equal(oklabDistance(hexToOklab('#b88d6e'), hexToOklab('#b88d6e')), 0, 'a color is no distance from itself');
assert.equal(hexToOklab('#fff').L, white.L, 'the short form reads as the long one');
assert.ok(oklabDistance(black, white) > 0.99 && oklabDistance(black, white) < 1.01, 'black to white is about 1');
assert.throws(() => hexToOklab('red'), /not a #rgb or #rrggbb color/);

// Test 1 (and 9): every preset file is a valid pixel lock of its measure.
const files = readdirSync(DIR).filter((file) => file.endsWith('.json')).sort();
assert.deepEqual(files.map((file) => file.slice(0, -5)), Object.keys(EXPECTED).sort(), 'the presets are exactly the ones named by measure');

/** A color closer than this to another one is a near-duplicate (CL-04): a reader of the sprite could not tell them apart. */
const NEAR_DUPLICATE = 0.02;

for (const file of files) {
  const id = file.slice(0, -5);
  const text = readFileSync(resolve(DIR, file), 'utf8');
  const parsed = parseStyleLock(text, file);
  assert.ok(parsed.ok, `${file} must read as a style lock:\n${parsed.ok ? '' : parsed.lines.join('\n')}`);
  const lock = parsed.value;
  const expected = EXPECTED[id];

  assert.equal(lock.direction, 'pixel', `${id} is a pixel lock`);
  assert.equal(lock.pixel?.size, expected.size, `${id} is ${expected.size} px tall`);
  assert.equal(lock.pixel?.colors, expected.colors, `${id} keeps ${expected.colors} colors`);
  assert.equal(lock.pixel?.displayScale, expected.displayScale, `${id} shows at ${expected.displayScale}x`);
  assert.equal(lock.pixel?.exportScale, 1, `${id} exports at 1x`);
  assert.equal(lock.scale.character, expected.size, `${id}: the character scale is the preset's height`);
  const tokens = Object.keys(lock.palette.tokens);
  assert.equal(tokens.length, expected.colors, `${id} holds ${expected.colors} tokens, has ${tokens.length}`);
  assert.ok(tokens.every((token) => /^[a-z]+\.\d+$/.test(token)), `${id}: tokens are named <ramp>.<step> (D-43)`);
  assert.equal(lock.outline.mode, 'single');
  assert.deepEqual(lock.light, { direction: 'nw' });
  assert.equal(lock.facings, 4);
  assert.deepEqual(lock.overrides, []);
  assert.equal(lock.palette.source, undefined, `${id}: a palette authored for Diorama names no outside source`);

  const ramped = new Set<string>();
  for (const [name, ramp] of Object.entries(lock.palette.ramps)) {
    assert.ok(ramp.length >= 3 && ramp.length <= 7, `${id}: the ramp ${name} has 3 to 7 steps, has ${ramp.length}`);
    ramp.forEach((token, i) => {
      assert.equal(token, `${name}.${i}`, `${id}: the ramp ${name} lists its steps dark to light as ${name}.<step>`);
      ramped.add(token);
    });
    for (let i = 1; i < ramp.length; i++) {
      const dark = hexToOklab(lock.palette.tokens[ramp[i - 1]]).L;
      const light = hexToOklab(lock.palette.tokens[ramp[i]]).L;
      assert.ok(light > dark, `${id}: ${ramp[i - 1]} to ${ramp[i]} must get lighter in OKLab (${dark.toFixed(3)} then ${light.toFixed(3)})`);
    }
  }
  assert.deepEqual([...ramped].sort(), [...tokens].sort(), `${id}: every token is in a ramp`);

  const lab = tokens.map((token) => ({ token, ...hexToOklab(lock.palette.tokens[token]) }));
  for (let i = 0; i < lab.length; i++) {
    for (let j = i + 1; j < lab.length; j++) {
      const distance = oklabDistance(lab[i], lab[j]);
      assert.ok(distance >= NEAR_DUPLICATE, `${id}: ${lab[i].token} and ${lab[j].token} are too close to tell apart (${distance.toFixed(4)})`);
    }
  }

  // The outline is the darkest color and the one highlight the lightest, as a pixel artist reads a palette.
  const lightest = lab.reduce((a, b) => (b.L > a.L ? b : a));
  const darkest = lab.reduce((a, b) => (b.L < a.L ? b : a));
  assert.equal(lock.outline.token, darkest.token, `${id}: the outline is the darkest token`);
  assert.deepEqual(lock.palette.highlights, [lightest.token], `${id}: the one highlight is the lightest token`);

  // Prohibition (D-04): presets are measures, never the name of a kind of game.
  assert.ok(!/\b(rpg|jrpg|platformer|roguelike|shooter|metroidvania)\b/i.test(text), `${id} must not name a genre`);
}

console.log('✨ The pixel presets tests passed.\n');
