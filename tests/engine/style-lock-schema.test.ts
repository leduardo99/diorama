/**
 * The style lock (LOCK-01, D-01, D-02): its strict schema, the hash the render cache reads it by, and the typed token reader
 * a theme builds its palette with. Run alone with `npx tsx tests/engine/style-lock-schema.test.ts`.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rampOf, tokensOf } from '@diorama/core';
import { parseStyleLock, type SchemaIssue } from '@diorama/schema';
import { formatStyleLock } from '../../apps/cli/commands/style-lock.js';
import { lockHashOf } from '../../apps/cli/render/lock-hash.js';

console.log('🧪 Checking the style lock ...\n');

const FILE = 'style.lock.json';

/** A complete lock, as a plain object a test can edit before it is written out as text. */
const lock = (): Record<string, any> => ({
  version: 1,
  direction: 'volume',
  palette: {
    source: { name: 'Test palette', author: 'Nobody', url: 'https://example.com/palette', licence: 'CC0-1.0', accessed: '2026-12-11' },
    tokens: { ink: '#15131a', skinLit: '#e8c8aa', skin: '#b88d6e', skinDark: '#6d4c3d' },
    ramps: { skin: ['skinDark', 'skin', 'skinLit'] },
    highlights: ['skinLit'],
  },
  outline: { mode: 'single', token: 'ink' },
  light: { direction: 'nw' },
  camera: { tilt: 48, heightBoost: 1.2 },
  scale: { character: 80 },
  facings: 4,
  overrides: [{ target: 'sprites/hero', field: 'outline.mode', value: 'none', reason: 'the hero is drawn with its own rim' }],
});

const read = (value: unknown) => parseJson(JSON.stringify(value));
const parseJson = (text: string) => parseStyleLock(text, FILE);
const failed = (value: unknown): SchemaIssue[] => {
  const result = read(value);
  assert.equal(result.ok, false, `${JSON.stringify(value).slice(0, 120)} must be refused`);
  return result.ok ? [] : result.issues;
};
const codes = (issues: SchemaIssue[]) => issues.map((i) => `${i.code}@${i.path.join('.')}`);

// Test 1: a full lock reads, and each of these is refused with its code and path.
assert.equal(read(lock()).ok, true, 'a complete lock must read');
const unknownKey = failed({ ...lock(), palete: {} });
assert.deepEqual(codes(unknownKey), ['schema.unknown-key@palete']);
assert.ok(unknownKey[0].hint.length > 0);
assert.deepEqual(codes(failed({ ...lock(), direction: 'cartoon' })), ['schema.invalid-value@direction']);
const badColor = lock();
badColor.palette.tokens.skin = 'red';
assert.deepEqual(codes(failed(badColor)), ['schema.invalid-value@palette.tokens.skin']);
const upperColor = lock();
upperColor.palette.tokens.skin = '#B88D6E';
assert.deepEqual(codes(failed(upperColor)), ['schema.invalid-value@palette.tokens.skin'], 'a color is lowercase #rrggbb');
const missingInRamp = lock();
missingInRamp.palette.ramps.skin = ['skinDark', 'nope', 'skinLit'];
const rampIssues = failed(missingInRamp);
assert.deepEqual(codes(rampIssues), ['schema.invalid-value@palette.ramps.skin.1']);
assert.ok(rampIssues[0].hint.includes('nope'), rampIssues[0].hint);
const missingHighlight = lock();
missingHighlight.palette.highlights = ['glint'];
assert.deepEqual(codes(failed(missingHighlight)), ['schema.invalid-value@palette.highlights.0']);
const noReason = lock();
noReason.overrides[0].reason = '';
assert.deepEqual(codes(failed(noReason)), ['schema.invalid-value@overrides.0.reason']);
assert.deepEqual(codes(failed({ ...lock(), facings: 6 })), ['schema.invalid-value@facings']);
const missingOutlineToken = lock();
missingOutlineToken.outline.token = 'nope';
assert.deepEqual(codes(failed(missingOutlineToken)), ['schema.invalid-value@outline.token']);
assert.equal(failed({ ...lock(), version: 2 })[0].code, 'schema.invalid-value');
assert.equal(failed({ ...lock(), scale: { character: 0 } })[0].code, 'schema.invalid-value');
// One direction: `volume`. A lock naming a removed direction or any other value is refused with `schema.invalid-value` at `direction`,
// and the pixel block it once had is an unknown key.
for (const named of ['pixel', 'painted', 'cartoon']) {
  const refused = failed({ ...lock(), direction: named });
  assert.deepEqual(codes(refused), ['schema.invalid-value@direction'], `direction "${named}" is refused`);
  assert.ok(refused[0].hint.includes('"volume"'), `the hint says what to write: ${refused[0].hint}`);
  assert.equal(refused[0].hint.includes('removed from Diorama on 2026-12-14'), named !== 'cartoon', `a removed direction is told it was removed: ${refused[0].hint}`);
}
assert.deepEqual(codes(failed({ ...lock(), direction: 3 })), ['schema.wrong-type@direction']);
const noDirection = lock();
delete noDirection.direction;
assert.deepEqual(codes(failed(noDirection)), ['schema.missing@direction']);
const withBlock = failed({ ...lock(), pixel: { size: 32, colors: 16, exportScale: 1, displayScale: 4 } });
assert.deepEqual(codes(withBlock), ['schema.unknown-key@pixel'], 'the pixel block is an unknown key');
assert.ok(withBlock[0].hint.includes('Allowed keys'), withBlock[0].hint);
// The light is a direction of eight or a vector.
assert.equal(read({ ...lock(), light: { vector: [-0.4, -0.6, 0.7] } }).ok, true);
assert.equal(failed({ ...lock(), light: { direction: 'up' } })[0].code, 'schema.invalid-value');

// Test 2 (adjacency): equal values stay two tokens, a token may sit in two ramps, a ramp may not list one token twice.
const twins = lock();
twins.palette.tokens.skinTwin = twins.palette.tokens.skin;
const twinsRead = read(twins);
assert.equal(twinsRead.ok, true, 'two tokens with the same color are two tokens');
if (twinsRead.ok) {
  assert.deepEqual(Object.keys(twinsRead.value.palette.tokens), ['ink', 'skinLit', 'skin', 'skinDark', 'skinTwin'], 'nothing is merged');
  assert.equal(twinsRead.value.palette.tokens.skin, twinsRead.value.palette.tokens.skinTwin);
}
const shared = lock();
shared.palette.ramps.warm = ['skinDark', 'skin'];
assert.equal(read(shared).ok, true, 'a token may appear in more than one ramp');
const repeated = lock();
repeated.palette.ramps.skin = ['skinDark', 'skin', 'skin'];
const repeatedIssues = failed(repeated);
assert.deepEqual(codes(repeatedIssues), ['schema.invalid-value@palette.ramps.skin']);
assert.ok(repeatedIssues[0].hint.includes('skin'), repeatedIssues[0].hint);

// Test 3 (empty): each says where and how to fix it; the small valid shapes read.
const noPalette = lock();
delete noPalette.palette;
const noPaletteIssues = failed(noPalette);
assert.deepEqual(codes(noPaletteIssues), ['schema.missing@palette']);
assert.ok(noPaletteIssues[0].hint.length > 0);
const noTokens = lock();
noTokens.palette.tokens = {};
noTokens.palette.ramps = {};
noTokens.palette.highlights = [];
noTokens.outline = { mode: 'none' };
const noTokensIssues = failed(noTokens);
assert.deepEqual(codes(noTokensIssues), ['schema.invalid-value@palette.tokens']);
assert.ok(noTokensIssues[0].hint.length > 0);
const emptyRamp = lock();
emptyRamp.palette.ramps.skin = [];
const emptyRampIssues = failed(emptyRamp);
assert.deepEqual(codes(emptyRampIssues), ['schema.invalid-value@palette.ramps.skin']);
assert.ok(emptyRampIssues[0].hint.length > 0);
const small = lock();
small.palette.ramps = { one: ['ink'] };
small.palette.highlights = [];
small.overrides = [];
assert.equal(read(small).ok, true, 'a one-token ramp, highlights: [] and overrides: [] are valid');
assert.deepEqual(parseJson('').ok ? [] : parseJson('').issues.map((i) => i.code), ['schema.empty']);
assert.deepEqual(parseJson('{').ok ? [] : parseJson('{').issues.map((i) => i.code), ['schema.not-json']);

// Test 4 (ordering): the hash ignores the key order of the file and tells a swap inside a ramp.
const a = lock();
const b = { overrides: a.overrides, facings: 4, scale: a.scale, camera: { heightBoost: 1.2, tilt: 48 }, light: a.light, outline: { token: 'ink', mode: 'single' }, palette: { highlights: a.palette.highlights, ramps: a.palette.ramps, tokens: Object.fromEntries(Object.entries(a.palette.tokens).reverse()), source: a.palette.source }, direction: 'volume', version: 1 };
assert.equal(lockHashOf(a), lockHashOf(b), 'the order of the keys of the file does not change the hash');
assert.match(lockHashOf(a), /^[0-9a-f]{64}$/);
const swapped = lock();
swapped.palette.ramps.skin = ['skin', 'skinDark', 'skinLit'];
assert.notEqual(lockHashOf(a), lockHashOf(swapped), 'the order inside a ramp changes the hash');
const readBack = read(swapped);
assert.ok(readBack.ok && readBack.value.palette.ramps.skin.join() === 'skin,skinDark,skinLit', 'a ramp keeps the order it is written in');
const recolored = lock();
recolored.palette.tokens.skin = '#b88d6f';
assert.notEqual(lockHashOf(a), lockHashOf(recolored), 'one token value changes the hash');

// Test 5: a token that is not in the lock is an error that names it, never a color.
const tokens = tokensOf(a as { palette: { tokens: Record<string, string> } });
assert.equal(tokens.skin, '#b88d6e');
assert.deepEqual(Object.keys(tokens), ['ink', 'skinLit', 'skin', 'skinDark']);
assert.throws(() => (tokens as Record<string, string>).nope, /nope/);
assert.equal(JSON.stringify(tokens), JSON.stringify(a.palette.tokens), 'a token object serialises like its plain data');
assert.equal((tokens as unknown as { then?: unknown }).then, undefined, 'a token object is not mistaken for a promise');
assert.equal('nope' in tokens, false);
assert.throws(() => {
  (tokens as Record<string, string>).skin = '#000000';
}, TypeError, 'the tokens are frozen');
assert.deepEqual(rampOf(a as { palette: { tokens: Record<string, string>; ramps: Record<string, string[]> } }, 'skin'), ['#6d4c3d', '#b88d6e', '#e8c8aa'], 'a ramp reads dark to light');
assert.throws(() => rampOf(a as { palette: { tokens: Record<string, string>; ramps: Record<string, string[]> } }, 'nope'), /nope/);

// Test 6: every committed lock still reads, and the formatter writes its text back byte for byte (so no lock and no atlas lockHash moves).
for (const dir of ['examples/soulkeeper', 'templates/project', 'tests/fixtures/primitives']) {
  const file = resolve(import.meta.dirname, '../..', dir, FILE);
  const text = readFileSync(file, 'utf8');
  const parsed = parseJson(text);
  assert.ok(parsed.ok, `${dir}/${FILE} must read`);
  if (parsed.ok) assert.equal(formatStyleLock(parsed.value), text, `${dir}/${FILE} is written back as it is`);
}

console.log('✨ style lock schema checks passed.\n');
