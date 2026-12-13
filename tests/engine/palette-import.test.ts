/**
 * Palette import (D-05) and the licence rule for stored palettes (D-35): the `.hex`, `.gpl` and PNG readers, the PNG decoder behind
 * them (every common 8-bit color type), the ramp proposal that orders and groups colors without inventing one, and the files under
 * templates/presets/palettes/. Run alone with `npx tsx tests/engine/palette-import.test.ts`.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { resolve } from 'node:path';
import { hexToOklab, oklabDistance } from '@diorama/core';
import { paletteImportSchema, parseStyleLock } from '@diorama/schema';
import { MAX_COLORS, parseGplPalette, parseHexPalette, proposeRamps, swatchesFromPng, tokensOfProposal } from '../../apps/cli/palette-import.js';
import { THRESHOLDS, nearDuplicateFindings, rampOrderFindings } from '@diorama/pixel';
import { decodePng, encodePng } from '../../apps/cli/png.js';

console.log('🧪 Checking palette import ...\n');

// Test 5: .hex
assert.deepEqual(parseHexPalette('B88D6E\n\n15131a\r\n#F4F1EA\n6d4c3d\n'), ['#b88d6e', '#15131a', '#f4f1ea', '#6d4c3d'], 'four colors in file order, blank line skipped');
assert.throws(() => parseHexPalette('b88d6e\n12345\n'), /line 2: .*not six hex digits/);
assert.throws(() => parseHexPalette('\n\n'), /no colors/);
assert.throws(() => parseHexPalette(Array.from({ length: MAX_COLORS + 1 }, (_, i) => i.toString(16).padStart(6, '0')).join('\n')), /picture, not a palette/);

// Test 6: .gpl
const gpl = ['GIMP Palette', 'Name: Test', 'Columns: 4', '# a comment', '184 141 110  Skin', '  21  19  26', '', '0 255 0 Green'].join('\n');
assert.deepEqual(parseGplPalette(gpl), ['#b88d6e', '#15131a', '#00ff00']);
assert.throws(() => parseGplPalette('Name: Test\n1 2 3'), /line 1: .*GIMP Palette/);
assert.throws(() => parseGplPalette('GIMP Palette\n300 0 0 Red'), /line 2: .*0 to 255/);
assert.throws(() => parseGplPalette('GIMP Palette\nred'), /line 2/);

// Test 7: the PNG decoder, on files built here chunk by chunk.
const chunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};
/** A PNG of `rows` (each already holding its filter byte then its bytes), with the chunks a test adds. */
function png(width: number, height: number, colorType: number, bitDepth: number, rows: number[][], extra: Buffer[] = [], interlace = 0): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = bitDepth;
  header[9] = colorType;
  header[12] = interlace;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    ...extra,
    chunk('IDAT', deflateSync(Buffer.from(rows.flat()))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const rgba = (image: ReturnType<typeof decodePng>) => [...image.pixels];

// type 6 and type 2 keep their own channels
const t6 = decodePng(png(2, 1, 6, 8, [[0, 255, 0, 0, 255, 0, 255, 0, 128]]));
assert.deepEqual([t6.width, t6.height, t6.channels, ...rgba(t6)], [2, 1, 4, 255, 0, 0, 255, 0, 255, 0, 128]);
const t2 = decodePng(png(2, 1, 2, 8, [[0, 10, 20, 30, 40, 50, 60]]));
assert.deepEqual([t2.channels, ...rgba(t2)], [3, 10, 20, 30, 40, 50, 60], 'RGB stays RGB, as every caller of decodePng expects');
// type 0: 8-bit and 2-bit gray
assert.deepEqual(rgba(decodePng(png(3, 1, 0, 8, [[0, 0, 128, 255]]))), [0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
assert.deepEqual(rgba(decodePng(png(4, 1, 0, 2, [[0, 0b00011011]]))), [0, 0, 0, 255, 85, 85, 85, 255, 170, 170, 170, 255, 255, 255, 255, 255], '2-bit gray is scaled to 8 bits');
assert.deepEqual(rgba(decodePng(png(2, 1, 0, 1, [[0, 0b01000000]]))), [0, 0, 0, 255, 255, 255, 255, 255], '1-bit gray');
// type 3: 8-bit with PLTE and tRNS, and 4-bit with a padded row and the Up filter
const plte = chunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255]));
const trns = chunk('tRNS', Buffer.from([255, 128]));
assert.deepEqual(rgba(decodePng(png(3, 1, 3, 8, [[0, 0, 1, 2]], [plte, trns]))), [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255], 'tRNS gives the alpha of the first entries, the rest are opaque');
const four = decodePng(png(3, 2, 3, 4, [[0, 0x01, 0x20], [2, 0x20, 0x00]], [plte]));
assert.deepEqual(rgba(four), [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, /* row 2 = row 1 + Up: indexes 2, 1, 2 */ 0, 0, 255, 255, 0, 255, 0, 255, 0, 0, 255, 255], '4-bit palette rows are padded to a byte and unfiltered');
assert.throws(() => decodePng(png(1, 1, 3, 8, [[0, 7]], [plte])), /palette index 7/);
assert.throws(() => decodePng(png(1, 1, 3, 8, [[0, 0]])), /without its palette/);
// type 4: gray with alpha
assert.deepEqual(rgba(decodePng(png(2, 1, 4, 8, [[0, 10, 200, 250, 255]]))), [10, 10, 10, 200, 250, 250, 250, 255]);
// the Sub filter on RGBA
assert.deepEqual(rgba(decodePng(png(2, 1, 6, 8, [[1, 10, 20, 30, 255, 5, 5, 5, 0]]))), [10, 20, 30, 255, 15, 25, 35, 255]);
// the limits name themselves
assert.throws(() => decodePng(png(1, 1, 2, 16, [[0, 0, 0, 0, 0, 0, 0]])), /16-bit PNG is not supported/);
assert.throws(() => decodePng(png(1, 1, 6, 8, [[0, 0, 0, 0, 0]], [], 1)), /interlaced PNG is not supported/);
assert.throws(() => decodePng(png(1, 1, 5 as number, 8, [[0, 0]])), /color type 5 is not supported/);
assert.throws(() => decodePng(png(1, 1, 2, 4, [[0, 0]])), /4-bit PNG is not supported for color type 2/);
assert.throws(() => decodePng(png(2, 2, 6, 8, [[0, 0, 0, 0, 0, 0, 0, 0, 0]])), /cut short/);
assert.throws(() => decodePng(png(70000, 70000, 6, 8, [[0]])), /too large/);
assert.throws(() => decodePng(png(1, 1, 6, 8, [[0, 0, 0, 0, 0]]).subarray(0, 40)), /cut short/);
// and what the exporter writes still reads back as it was
const pixels = Buffer.from([1, 2, 3, 255, 4, 5, 6, 0]);
assert.ok(decodePng(encodePng(2, 1, pixels)).pixels.equals(pixels));

// swatches: distinct opaque colors in raster order; transparent ones skipped; a picture refused
assert.deepEqual(swatchesFromPng(encodePng(3, 1, Buffer.from([255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255]))), ['#ff0000'], 'a repeated color once, a clear pixel not at all');
assert.deepEqual(swatchesFromPng(png(2, 1, 3, 8, [[0, 1, 0]], [plte])), ['#00ff00', '#ff0000'], 'an indexed swatch file reads in raster order');
const wide = Buffer.alloc(17 * 16 * 4);
for (let i = 0; i < 17 * 16; i++) wide.writeUInt32BE(((i + 1) << 8 | 255) >>> 0, i * 4);
assert.throws(() => swatchesFromPng(encodePng(17, 16, wide)), /picture, not a palette/);
assert.throws(() => swatchesFromPng(encodePng(1, 1, Buffer.from([1, 2, 3, 0]))), /no opaque pixel/);
assert.throws(() => swatchesFromPng(png(60000, 60000, 3, 1, [[0, 0]], [plte])), /picture, not a palette/, 'a small file that declares a huge picture is refused before it is inflated');

// Test 8: the proposal.
const TWELVE = ['#101010', '#a0a0a0', '#606060', '#f0f0f0', '#a03030', '#5a1a1a', '#e06060', '#3050a0', '#1a2a5a', '#6090e0', '#206030', '#60c060'];
const proposal = proposeRamps(TWELVE);
assert.deepEqual(proposeRamps(TWELVE), proposal, 'the same colors give the same proposal');
assert.ok(paletteImportSchema.safeParse(proposal).success, 'the proposal fits the schema the command prints');
assert.deepEqual(proposal.colors, TWELVE.map((c) => c.toLowerCase()), 'the colors in the order given');
assert.deepEqual(proposal.ramps[0], { name: 'neutral', tokens: ['#101010', '#606060', '#a0a0a0', '#f0f0f0'] }, 'grays form neutral, dark to light');
assert.deepEqual([...proposal.ramps.map((r) => r.tokens).flat()].sort(), [...TWELVE].sort(), 'nothing is added or dropped');
assert.ok(proposal.ramps.every((r) => /^(neutral|hue\d{3}[a-z]?)$/.test(r.name)), `names: ${proposal.ramps.map((r) => r.name).join(', ')}`);
for (const ramp of proposal.ramps) {
  const lightness = ramp.tokens.map((c) => hexToOklab(c).L);
  assert.deepEqual([...lightness].sort((a, b) => a - b), lightness, `${ramp.name} is ordered by OKLab lightness`);
}
assert.deepEqual(proposal.notes, [], 'a clean palette has nothing to flag');

// near-duplicates and repeats, a ramp of one, and the order of the input not mattering for the ramps
const flagged = proposeRamps(['#808080', '#818181', '#202020', '#202020', '#ff8800']);
const kinds = flagged.notes.map((n) => n.kind);
assert.deepEqual(flagged.colors, ['#808080', '#818181', '#202020', '#ff8800'], 'a repeated color is kept once');
assert.ok(flagged.notes.some((n) => n.kind === 'near-duplicate' && n.colors.length === 2 && n.colors.includes('#808080') && n.colors.includes('#818181')), `the near pair is named: ${JSON.stringify(flagged.notes)}`);
assert.ok(flagged.notes.some((n) => n.kind === 'near-duplicate' && n.colors.length === 1 && n.colors[0] === '#202020'), 'the repeat is said');
assert.ok(flagged.notes.filter((n) => n.kind === 'near-duplicate' && n.colors.length === 2).every((n) => typeof n.distance === 'number' && n.distance < 0.02), 'a near pair carries its distance, for a reader that says it in its own language');
assert.ok(flagged.notes.filter((n) => n.kind === 'ramp-length').every((n) => typeof n.ramp === 'string'), 'a ramp note names its ramp');
assert.ok(kinds.includes('ramp-length') && flagged.notes.some((n) => n.kind === 'ramp-length' && n.colors[0] === '#ff8800'), 'a ramp of one color is flagged');
assert.deepEqual(proposeRamps([...TWELVE].reverse()).ramps, proposal.ramps, 'the ramps do not depend on the order of the file');
const long = proposeRamps(Array.from({ length: 10 }, (_, i) => `#${(i * 20 + 20).toString(16).padStart(2, '0').repeat(3)}`));
assert.ok(long.notes.some((n) => n.kind === 'ramp-length' && n.detail.includes('10 colors')), 'a ramp of 10 is flagged');

// equal lightness inside a ramp: two different colors of one hue whose OKLab lightness differs by less than 1e-6, found once by a search
const tie = ['#a05030', '#846056'];
const gap = Math.abs(hexToOklab(tie[0]).L - hexToOklab(tie[1]).L);
assert.ok(gap < 1e-6 && oklabDistance(hexToOklab(tie[0]), hexToOklab(tie[1])) > THRESHOLDS['CL-04'], `the pair is a tie (${gap}) and not a near-duplicate`);
const tied = proposeRamps(tie);
assert.ok(tied.notes.some((n) => n.kind === 'equal-lightness' && n.colors.length === 2 && tie.every((c) => n.colors.includes(c))), `the tie is reported: ${JSON.stringify(tied.notes)}`);
assert.equal(tied.ramps.length, 1, 'the two colors are one ramp');

// Test 6 (02-12): the notes of the proposal are the findings of the CL-02 and CL-04 checks on the proposal read as a lock, so the rule is computed once:
// one note for each finding, naming the same colors; the repeat of a color is the only near-duplicate note the checks do not make.
for (const colors of [TWELVE, ['#808080', '#818181', '#202020', '#202020', '#ff8800'], tie, ['#a05030', '#846056', '#a05031']]) {
  const result = proposeRamps(colors);
  const lock = { palette: tokensOfProposal(result) };
  const hexes = (note: { colors: string[] }) => [...note.colors].sort().join(' ');
  const nearNotes = result.notes.filter((n) => n.kind === 'near-duplicate' && n.colors.length === 2).map(hexes).sort();
  const nearFindings = nearDuplicateFindings(lock);
  assert.equal(nearNotes.length, nearFindings.length, `one near-duplicate note for each CL-04 finding: ${JSON.stringify(result.notes)}`);
  const lightNotes = result.notes.filter((n) => n.kind === 'equal-lightness');
  assert.equal(lightNotes.length, rampOrderFindings(lock).length, 'one equal-lightness note for each CL-02 finding');
}

// Test 10: a public palette stored in the repository has its author's own licence, and none of NC, ND or unknown.
const STORED = resolve('templates', 'presets', 'palettes');
const ALLOWED = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'MIT'];
const stored = existsSync(STORED) ? readdirSync(STORED).filter((file) => file.endsWith('.json')) : [];
for (const file of stored) {
  const parsed = parseStyleLock(readFileSync(resolve(STORED, file), 'utf8'), file);
  assert.ok(parsed.ok, `${file} must read as a style lock:\n${parsed.ok ? '' : parsed.lines.join('\n')}`);
  const source = parsed.value.palette.source;
  assert.ok(source, `${file} records where its palette comes from (palette.source)`);
  for (const field of ['author', 'url', 'accessed', 'licence'] as const) assert.ok(source[field].length > 0, `${file}: source.${field}`);
  assert.ok(/^https:\/\//.test(source.url), `${file}: the source is the author's page, ${source.url}`);
  assert.ok(ALLOWED.includes(source.licence), `${file}: the licence ${source.licence} is not one of ${ALLOWED.join(', ')}`);
  assert.ok(!/(^|[-\s])(NC|ND)(\b|-)|unknown|none-stated/i.test(source.licence), `${file}: no NC, ND or unknown licence`);
  // A stored palette passes the importer's own notes: its ramps get lighter at each step and none has fewer than 2 colors.
  for (const [name, ramp] of Object.entries(parsed.value.palette.ramps)) {
    assert.ok(ramp.length >= 2, `${file}: the ramp ${name} has at least 2 colors`);
    const lightness = ramp.map((token) => hexToOklab(parsed.value.palette.tokens[token]).L);
    assert.deepEqual([...lightness].sort((a, b) => a - b), lightness, `${file}: ${name} is ordered dark to light`);
    assert.equal(new Set(lightness).size, lightness.length, `${file}: ${name} has no equal lightness`);
  }
}
assert.ok(stored.includes('pico-8.json'), 'PICO-8 is stored: its author\'s FAQ grants it under CC0');
for (const refused of ['dawnbringer-32', 'endesga-32', 'sweetie-16']) assert.ok(!stored.includes(`${refused}.json`), `${refused} states no licence on its author's page and is import-only`);

console.log('✨ The palette import tests passed.\n');
