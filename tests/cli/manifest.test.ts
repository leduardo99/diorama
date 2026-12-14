import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { encodePng } from '../../apps/cli/png.js';
import { canonicalJson, diffSets, hashPixels, type SheetHash } from '../../apps/cli/sheet-hash.js';

console.log('🧪 Checking the export manifest ...\n');

const root = mkdtempSync(join(tmpdir(), 'diorama-manifest-'));

/** An RGBA image of one flat colour, with `dot` set to white when given (an `[x, y]` pixel). */
const image = (w: number, h: number, color: [number, number, number, number], dot?: [number, number]): Buffer => {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set(color, i * 4);
  if (dot) rgba.set([255, 255, 255, 255], (dot[1] * w + dot[0]) * 4);
  return encodePng(w, h, rgba);
};
const put = (dir: string, file: string, body: string | Buffer) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), body);
};
/** Two sheets, one at the top of the folder and one below a directory. */
const makeAssets = (name: string): string => {
  const dir = join(root, name);
  put(dir, 'a.png', image(4, 4, [10, 20, 30, 255]));
  put(dir, 'a.json', '{"frames":{"x":{"w":4,"h":4}},"meta":{"scale":1}}');
  put(dir, 'dir/b.png', image(2, 2, [200, 100, 50, 255]));
  put(dir, 'dir/b.json', '{"frames":{"y":{"w":2,"h":2}}}');
  return dir;
};
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, sum]);
};
const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
/** An 8-bit RGB PNG (colour type 2) of one flat colour: the encoder only writes RGBA, so this one is built by hand. */
const rgbPng = (w: number, h: number, color: [number, number, number]): Buffer => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(color, y * (1 + w * 3) + 1 + x * 3);
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
/** An 8-bit indexed PNG (colour type 3) of one flat colour: index 1 of a two-entry palette, index 0 clear. The manifest tells such a sheet by its colour type. */
const indexedPng = (w: number, h: number, color: [number, number, number]): Buffer => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 3, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (1 + w), 1);
  for (let y = 0; y < h; y++) raw[y * (1 + w)] = 0;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('PLTE', Buffer.from([0, 0, 0, ...color])), chunk('tRNS', Buffer.from([0])), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const run = (...args: string[]) => spawnSync('npx', ['tsx', 'scripts/manifest.ts', ...args], { encoding: 'utf8' });
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

try {
  // Tests 1-3: write, check, catch one changed pixel.
  const assets = makeAssets('assets');
  const manifest = join(root, 'manifest.json');
  const corrected = join(root, 'corrected.json');

  let r = run('write', '--set', `sample=${assets}`, '--out', manifest);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const written = read(manifest);
  assert.equal(written.version, 2, 'a manifest is written as version 2');
  assert.equal(written.sets.sample.platform, undefined, 'a set of RGBA sheets records no platform of its own');
  assert.ok(written.sets.sample.sheets.a, 'a sheet at the top of the folder is keyed by its name');
  assert.ok(written.sets.sample.sheets['dir/b'], 'a sheet below a directory is keyed by its path with /');
  assert.match(written.sets.sample.sheets.a.pixels, /^[0-9a-f]{64}$/);
  assert.match(written.sets.sample.sheets.a.atlas, /^[0-9a-f]{64}$/);
  assert.equal(written.sets.sample.sheets.a.size, '4x4');

  r = run('check', '--set', `sample=${assets}`, '--manifest', manifest, '--out', corrected);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /The manifest matches\./);

  put(assets, 'a.png', image(4, 4, [10, 20, 30, 255], [1, 1]));
  r = run('check', '--set', `sample=${assets}`, '--manifest', manifest, '--out', corrected);
  assert.equal(r.status, 1, 'one changed pixel fails the check');
  assert.match(r.stdout, /changed: 1\n\s+a\b/, 'the changed sheet is named under "changed"');
  assert.doesNotMatch(r.stdout, /dir\/b/, 'a sheet that did not change is not listed');
  const fixed = read(corrected);
  assert.notEqual(fixed.sets.sample.sheets.a.pixels, written.sets.sample.sheets.a.pixels, 'the corrected manifest holds the new hash');
  assert.equal(fixed.sets.sample.sheets['dir/b'].pixels, written.sets.sample.sheets['dir/b'].pixels, 'and keeps the old hash of the rest');

  // Test 4: the order of an atlas's keys and a negative zero do not change what is hashed.
  const sheetOf = (name: string, atlas: string): string => {
    const dir = join(root, name);
    put(dir, 'a.png', image(2, 2, [1, 2, 3, 255]));
    put(dir, 'a.json', atlas);
    return dir;
  };
  const hashOf = (dir: string, out: string) => {
    assert.equal(run('write', '--set', `s=${dir}`, '--out', out).status, 0);
    return read(out).sets.s.sheets.a;
  };
  const forward = hashOf(sheetOf('order-1', '{"a":1,"b":{"c":[1,2],"d":null}}'), join(root, 'o1.json'));
  const reversed = hashOf(sheetOf('order-2', '{ "b": { "d": null, "c": [1, 2] }, "a": 1 }'), join(root, 'o2.json'));
  assert.equal(forward.atlas, reversed.atlas, 'key order is not a difference (key order)');
  assert.equal(canonicalJson({ v: -0 }), canonicalJson({ v: 0 }), 'negative zero is written as zero');
  assert.equal(canonicalJson({ b: [2, 1], a: 'x' }), '{"a":"x","b":[2,1]}', 'keys sort, arrays keep their order');
  const changedValue = hashOf(sheetOf('order-3', '{"a":2,"b":{"c":[1,2],"d":null}}'), join(root, 'o3.json'));
  assert.notEqual(forward.atlas, changedValue.atlas, 'a changed value is a difference');
  const reorderedArray = hashOf(sheetOf('order-4', '{"a":1,"b":{"c":[2,1],"d":null}}'), join(root, 'o4.json'));
  assert.notEqual(forward.atlas, reorderedArray.atlas, 'array order is kept, so a reordered array is a difference');

  // Test 5: the same image as RGB and as RGBA hashes the same; a size change does not hide.
  const asRgb = hashPixels(rgbPng(3, 2, [9, 8, 7]));
  const asRgba = hashPixels(image(3, 2, [9, 8, 7, 255]));
  assert.deepEqual(asRgb, asRgba, 'RGB and RGBA of the same pixels hash alike (RGB vs RGBA)');
  const wider = hashPixels(image(4, 2, [9, 8, 7, 255]));
  assert.notEqual(wider.size, asRgba.size);
  assert.notEqual(wider.pixels, asRgba.pixels, 'a 1-px size change changes the pixels hash');
  const transposed = hashPixels(image(2, 3, [9, 8, 7, 255]));
  assert.notEqual(transposed.pixels, asRgba.pixels, 'the same pixel count in another shape differs');

  // Test 6: sets that are not checked are carried forward byte for byte.
  const synthetic = makeAssets('synthetic');
  const both = join(root, 'both.json');
  assert.equal(run('write', '--set', `synthetic=${synthetic}`, '--set', `sample=${assets}`, '--out', both).status, 0);
  put(synthetic, 'dir/b.png', image(2, 2, [0, 0, 0, 255]));
  const carried = join(root, 'carried.json');
  r = run('check', '--set', `synthetic=${synthetic}`, '--manifest', both, '--out', carried);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /changed: 1\n\s+dir\/b\b/);
  /** The text of one set in a manifest file, from its opening line to its closing brace. */
  const lineOf = (file: string, set: string) => {
    const text = readFileSync(file, 'utf8');
    const from = text.indexOf(`\n    "${set}": {`);
    assert.ok(from >= 0, `${set} is in ${file}`);
    return text.slice(from, text.indexOf('\n    }', from));
  };
  assert.equal(lineOf(carried, 'sample'), lineOf(both, 'sample'), 'carry-forward keeps the other set unchanged');
  assert.notEqual(lineOf(carried, 'synthetic'), lineOf(both, 'synthetic'), 'and the checked set takes the new hashes');

  // Test 7: a deleted sheet is removed, a new one is added.
  const moving = makeAssets('moving');
  const movingManifest = join(root, 'moving-manifest.json');
  assert.equal(run('write', '--set', `m=${moving}`, '--out', movingManifest).status, 0);
  rmSync(join(moving, 'dir/b.png'));
  rmSync(join(moving, 'dir/b.json'));
  put(moving, 'c.png', image(2, 2, [5, 5, 5, 255]));
  r = run('check', '--set', `m=${moving}`, '--manifest', movingManifest, '--out', join(root, 'moving-fixed.json'));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /removed: 1\n\s+dir\/b\b/);
  assert.match(r.stdout, /added: 1\n\s+c\b/);

  // Test 8: no committed manifest is a failure that still hands over the corrected one.
  const noFile = join(root, 'no-such-manifest.json');
  const fromNothing = join(root, 'from-nothing.json');
  r = run('check', '--set', `sample=${assets}`, '--manifest', noFile, '--out', fromNothing);
  assert.equal(r.status, 1, 'a missing manifest is not a pass (missing manifest)');
  assert.match(r.stdout + r.stderr, /no committed manifest was found/i);
  assert.ok(read(fromNothing).sets.sample.sheets.a, 'and the corrected manifest is written');

  // Test 9: two sheets with the same pixels stay two entries.
  const twins = join(root, 'twins');
  put(twins, 'one.png', image(2, 2, [7, 7, 7, 255]));
  put(twins, 'two.png', image(2, 2, [7, 7, 7, 255]));
  const twinsManifest = join(root, 'twins.json');
  assert.equal(run('write', '--set', `t=${twins}`, '--out', twinsManifest).status, 0);
  const twinSheets = read(twinsManifest).sets.t.sheets;
  assert.deepEqual(Object.keys(twinSheets), ['one', 'two'], 'identical pixels are two entries, keyed by path (identical pixels)');
  assert.equal(twinSheets.one.pixels, twinSheets.two.pixels);
  assert.equal(twinSheets.one.atlas, null, 'a sheet with no atlas has a null atlas hash');

  // Test 10: writing twice gives the same bytes, with one sheet per line and a final newline.
  const again = join(root, 'again.json');
  assert.equal(run('write', '--set', `sample=${assets}`, '--out', manifest).status, 0);
  assert.equal(run('write', '--set', `sample=${assets}`, '--out', again).status, 0);
  assert.equal(readFileSync(manifest, 'utf8'), readFileSync(again, 'utf8'), 'write is deterministic');
  const text = readFileSync(manifest, 'utf8');
  assert.ok(text.endsWith('}\n'), 'the file ends with a newline');
  assert.equal(text.split('\n').filter(l => l.includes('"pixels"')).length, 2, 'one sheet per line');

  // Test 11: usage and input errors exit 2 with "Error:" on stderr, never a pass.
  const empty = join(root, 'empty');
  mkdirSync(empty);
  put(empty, 'notes.txt', 'no sheet here');
  const corrupt = join(root, 'corrupt');
  put(corrupt, 'x.png', 'this is not a png');
  const badAtlas = join(root, 'bad-atlas');
  put(badAtlas, 'x.png', image(2, 2, [1, 1, 1, 255]));
  put(badAtlas, 'x.json', '{ not json');
  const out = join(root, 'out.json');
  const usageCases: [string, string[]][] = [
    ['an empty set', ['write', '--set', `e=${empty}`, '--out', out]],
    ['a missing folder', ['write', '--set', `e=${join(root, 'nope')}`, '--out', out]],
    ['an unknown command', ['frobnicate', '--out', out]],
    ['a missing --out', ['write', '--set', `s=${assets}`]],
    ['a missing --manifest', ['check', '--set', `s=${assets}`, '--out', out]],
    ['a --set with no name', ['write', '--set', assets, '--out', out]],
    ['an unknown option', ['write', '--set', `s=${assets}`, '--out', out, '--wat', '1']],
    ['a corrupt PNG', ['write', '--set', `c=${corrupt}`, '--out', out]],
    ['a corrupt atlas', ['write', '--set', `c=${badAtlas}`, '--out', out]],
    ['an --out that is the --manifest', ['check', '--set', `s=${assets}`, '--manifest', manifest, '--out', manifest]],
  ];
  for (const [what, args] of usageCases) {
    r = run(...args);
    assert.equal(r.status, 2, `${what} exits 2 (exit code 2): ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /^Error: /m, `${what} says Error: on stderr`);
    assert.doesNotMatch(r.stderr, /\n\s+at /, `${what} prints no stack trace`);
  }
  assert.match(run('write', '--set', `c=${corrupt}`, '--out', out).stderr, /x\.png: /, 'a corrupt file is named');
  assert.equal(existsSync(out), false, 'a failed write leaves no file behind');

  // Test 12: check never writes the committed manifest and leaves no temporary file.
  const committedBefore = readFileSync(manifest, 'utf8');
  put(assets, 'a.png', image(4, 4, [99, 99, 99, 255]));
  const checked = join(root, 'checked.json');
  r = run('check', '--set', `sample=${assets}`, '--manifest', manifest, '--out', checked);
  assert.equal(r.status, 1);
  assert.equal(readFileSync(manifest, 'utf8'), committedBefore, 'the committed manifest is not touched');
  assert.ok(existsSync(checked));
  assert.deepEqual(readdirSync(root).filter(f => f.includes('.tmp')), [], 'no temporary file is left beside --out');
  
  // A set recorded for another platform is not compared here: the differences would be the platform's, not the change's (D-42).
  const foreign = join(root, 'foreign.json');
  writeFileSync(foreign, readFileSync(manifest, 'utf8').replace(/"platform": "(?!any)[^"]*"/, '"platform": "plan9-mips"'));
  r = run('check', '--set', `sample=${assets}`, '--manifest', foreign, '--out', join(root, 'foreign-fixed.json'));
  assert.equal(r.status, 2, 'a Chromium-rendered set recorded on another platform is a usage error, not a list of differences');
  assert.match(r.stderr, /^Error: set "sample" is compared on plan9-mips and this machine is /m);
  assert.equal(existsSync(join(root, 'foreign-fixed.json')), false, 'and nothing is written');
  r = run('check', '--set', `fresh=${makeAssets('fresh')}`, '--manifest', foreign, '--out', join(root, 'foreign-fresh.json'));
  assert.equal(r.status, 2, 'a new set without a platform belongs to the manifest\'s platform too');

  // A long list is cut at 40 lines with a count, as compare-exports does.
  const many = join(root, 'many');
  for (let i = 0; i < 45; i++) put(many, `s${String(i).padStart(2, '0')}.png`, image(1, 1, [i, 0, 0, 255]));
  r = run('check', '--set', `many=${many}`, '--manifest', noFile, '--out', join(root, 'many-fixed.json'));
  assert.match(r.stdout, /added: 45\n/);
  assert.match(r.stdout, /… and 5 more/);

  // Test 13: a changed sheet is told as `pixels`, `atlas` or `both` (a size change counts as pixels).
  {
    const sheet = (pixels: string, atlas: string | null, size = '4x4'): SheetHash => ({ pixels, atlas, size });
    const before = { same: sheet('p1', 'a1'), atlasOnly: sheet('p2', 'a2'), pixelsOnly: sheet('p3', 'a3'), both: sheet('p4', 'a4'), resized: sheet('p5', 'a5'), gained: sheet('p6', null), gone: sheet('p7', 'a7') };
    const after = { same: sheet('p1', 'a1'), atlasOnly: sheet('p2', 'b2'), pixelsOnly: sheet('q3', 'a3'), both: sheet('q4', 'b4'), resized: sheet('p5', 'a5', '8x8'), gained: sheet('p6', 'b6'), added: sheet('p8', null) };
    const { gone: _gone, ...rest } = before;
    const diff = diffSets(before, after);
    assert.deepEqual(diff.changed, [
      { key: 'atlasOnly', kind: 'atlas' }, { key: 'both', kind: 'both' }, { key: 'gained', kind: 'atlas' }, { key: 'pixelsOnly', kind: 'pixels' }, { key: 'resized', kind: 'pixels' },
    ], 'each changed sheet has its kind, sorted by key');
    assert.deepEqual(diff.added, ['added']);
    assert.deepEqual(diff.removed, ['gone']);
    assert.deepEqual(diffSets(rest, rest), { changed: [], added: [], removed: [] });
  }

  // Test 14: `diff <old> <new> [--expect atlas-only]` compares two manifests, so it runs on any machine.
  {
    const base = makeAssets('diff-base');
    const baseManifest = join(root, 'diff-base.json');
    assert.equal(run('write', '--set', `s=${base}`, '--out', baseManifest).status, 0);

    const atlasOnly = makeAssets('diff-atlas');
    put(atlasOnly, 'a.json', '{"frames":{"x":{"w":4,"h":4}},"meta":{"scale":1,"lockHash":"abc"}}');
    const atlasManifest = join(root, 'diff-atlas.json');
    assert.equal(run('write', '--set', `s=${atlasOnly}`, '--out', atlasManifest).status, 0);

    let d = run('diff', baseManifest, baseManifest, '--expect', 'atlas-only');
    assert.equal(d.status, 0, `identical manifests are atlas-only: ${d.stdout}${d.stderr}`);
    d = run('diff', baseManifest, baseManifest);
    assert.equal(d.status, 0, 'identical manifests exit 0 without --expect too');
    assert.match(d.stdout, /No sheet differs/);

    d = run('diff', baseManifest, atlasManifest, '--expect', 'atlas-only');
    assert.equal(d.status, 0, `an atlas-only difference passes: ${d.stdout}${d.stderr}`);
    assert.match(d.stdout, /changed: 1\n\s+a \[atlas\]/, 'the sheet is listed with its kind');
    assert.match(d.stdout, /1 sheet changed: 1 atlas, 0 pixels, 0 both/);
    d = run('diff', baseManifest, atlasManifest);
    assert.equal(d.status, 1, 'without --expect any difference exits 1');

    const pixels = makeAssets('diff-pixels');
    put(pixels, 'a.json', '{"frames":{"x":{"w":4,"h":4}},"meta":{"scale":1,"lockHash":"abc"}}');
    put(pixels, 'dir/b.png', image(2, 2, [1, 1, 1, 255]));
    const pixelsManifest = join(root, 'diff-pixels.json');
    assert.equal(run('write', '--set', `s=${pixels}`, '--out', pixelsManifest).status, 0);
    d = run('diff', baseManifest, pixelsManifest, '--expect', 'atlas-only');
    assert.equal(d.status, 1, 'a changed pixel fails --expect atlas-only');
    assert.match(d.stdout, /dir\/b \[pixels\]/, 'and names the sheet');

    const resized = makeAssets('diff-resized');
    put(resized, 'dir/b.png', image(3, 3, [200, 100, 50, 255]));
    const resizedManifest = join(root, 'diff-resized.json');
    assert.equal(run('write', '--set', `s=${resized}`, '--out', resizedManifest).status, 0);
    d = run('diff', baseManifest, resizedManifest, '--expect', 'atlas-only');
    assert.equal(d.status, 1, 'a size change is a pixel change');

    const fewer = makeAssets('diff-fewer');
    rmSync(join(fewer, 'dir/b.png'));
    rmSync(join(fewer, 'dir/b.json'));
    const fewerManifest = join(root, 'diff-fewer.json');
    assert.equal(run('write', '--set', `s=${fewer}`, '--out', fewerManifest).status, 0);
    d = run('diff', baseManifest, fewerManifest, '--expect', 'atlas-only');
    assert.equal(d.status, 1, 'a removed sheet fails --expect atlas-only');
    assert.match(d.stdout, /removed: 1\n\s+dir\/b/);
    d = run('diff', fewerManifest, baseManifest, '--expect', 'atlas-only');
    assert.equal(d.status, 1, 'an added sheet fails it too');
    assert.match(d.stdout, /added: 1\n\s+dir\/b/);

    const otherSet = join(root, 'diff-other-set.json');
    assert.equal(run('write', '--set', `t=${base}`, '--out', otherSet).status, 0);
    assert.equal(run('diff', baseManifest, otherSet, '--expect', 'atlas-only').status, 1, 'a set that appears or disappears is not atlas-only');

    for (const args of [['diff', baseManifest], ['diff', baseManifest, atlasManifest, '--expect', 'pixels'], ['diff', baseManifest, atlasManifest, '--wat'], ['diff', baseManifest, join(root, 'nope.json')], ['write', '--set', `s=${base}`, '--out', join(root, 'x.json'), '--expect', 'atlas-only']]) {
      d = run(...args);
      assert.equal(d.status, 2, `${args.join(' ')} is a usage error: ${d.stdout}${d.stderr}`);
      assert.match(d.stderr, /^Error: /m);
    }

    // `check` prints the same classification for each changed sheet.
    const checked14 = run('check', '--set', `s=${atlasOnly}`, '--manifest', baseManifest, '--out', join(root, 'diff-check.json'));
    assert.equal(checked14.status, 1);
    assert.match(checked14.stdout, /changed: 1\n\s+a \[atlas\]/, 'check says the kind too');
  }

  // Test 15 (D-42): version 2 carries a platform for each set, and a version 1 file still reads, every hash as it was.
  {
    /** A set of 8-bit indexed PNGs, which no backend writes any more but the manifest still tells by their colour type, and an atlas. */
    const indexed = (name: string, shade = 10): string => {
      const dir = join(root, name);
      put(dir, 'props/crate.png', indexedPng(4, 4, [shade, 20, 30]));
      put(dir, 'props/crate.json', '{"frames":{"crate":{"w":4,"h":4}},"meta":{"filter":"nearest"}}');
      return dir;
    };
    const pixelAssets = indexed('pixel-set');
    const rgbaAssets = makeAssets('mixed-rgba');
    const both = join(root, 'v2.json');
    assert.equal(run('write', '--set', `pixel=${pixelAssets}`, '--set', `chromium=${rgbaAssets}`, '--out', both).status, 0);
    const v2 = read(both);
    assert.equal(v2.version, 2);
    assert.equal(v2.sets.pixel.platform, 'any', 'a set of indexed PNGs is recorded as platform "any"');
    assert.equal(v2.sets.chromium.platform, undefined, 'a set of RGBA sheets records none');
    assert.equal(v2.sets.pixel.sheets['props/crate'].size, '4x4');
    assert.equal(readFileSync(both, 'utf8').split('\n').filter(l => l.includes('"pixels"')).length, 3, 'still one sheet per line');
    assert.equal(run('write', '--set', `mixed=${join(root, 'half')}`, '--out', join(root, 'x2.json')).status, 2, 'a missing folder is still a usage error');
    const halfway = join(root, 'half');
    put(halfway, 'a.png', image(2, 2, [1, 1, 1, 255]));
    put(halfway, 'b.png', indexedPng(2, 2, [1, 1, 1]));
    assert.equal(run('write', '--set', `half=${halfway}`, '--out', join(root, 'half.json')).status, 0);
    assert.equal(read(join(root, 'half.json')).sets.half.platform, undefined, 'one RGBA sheet among indexed ones is not a set that is the same everywhere');

    // Version 1 -> 2: the same hashes, read and compared.
    const v1 = join(root, 'v1.json');
    writeFileSync(v1, JSON.stringify({ version: 1, platform: v2.platform, sets: { pixel: v2.sets.pixel.sheets, chromium: v2.sets.chromium.sheets } }, null, 2));
    let d = run('diff', v1, both);
    assert.equal(d.status, 1, 'the format and the platform of the pixel set differ');
    assert.match(d.stdout, /Set "pixel": platform of the manifest -> any\./);
    assert.match(d.stdout, /0 sheets changed: 0 atlas, 0 pixels, 0 both; 0 added, 0 removed; 1 platform change\./, 'and no sheet differs');
    let c = run('check', '--set', `chromium=${rgbaAssets}`, '--manifest', v1, '--out', join(root, 'v1-out.json'));
    assert.equal(c.status, 0, `a version 1 manifest checks as it did: ${c.stdout}${c.stderr}`);
    assert.match(c.stdout, /The manifest matches\./);
    // Adding the pixel set to a version 1 manifest: the corrected file is version 2, every sheet it had unchanged, the new set "any".
    const v1Fixed = join(root, 'v1-fixed.json');
    const v1Chromium = join(root, 'v1-chromium.json');
    writeFileSync(v1Chromium, JSON.stringify({ version: 1, platform: v2.platform, sets: { chromium: v2.sets.chromium.sheets } }, null, 2));
    c = run('check', '--set', `chromium=${rgbaAssets}`, '--set', `pixel=${pixelAssets}`, '--manifest', v1Chromium, '--out', v1Fixed);
    assert.equal(c.status, 1, 'a set that is new fails the check, as any new sheet does');
    assert.match(c.stdout, /Set "pixel" \(platform any\):\nadded: 1\n\s+props\/crate/);
    const upgraded = read(v1Fixed);
    assert.equal(upgraded.version, 2);
    assert.deepEqual(upgraded.sets.chromium.sheets, v2.sets.chromium.sheets, 'every sheet of version 1 comes through with the hashes it had');
    assert.deepEqual(upgraded.sets.pixel, v2.sets.pixel);
    d = run('diff', v1Chromium, v1Fixed);
    assert.match(d.stdout, /Set "pixel" is new \(platform any\)\./);
    assert.match(d.stdout, /0 sheets changed: .*1 added, 0 removed/, 'the diff of the upgrade adds the pixel sheets and changes none');
    assert.equal(run('diff', v1Chromium, v1Fixed, '--expect', 'atlas-only').status, 1, 'a new set is not atlas-only');
    // The file is read back the same: version 2 round trips with every hash unchanged.
    assert.equal(run('check', '--set', `chromium=${rgbaAssets}`, '--set', `pixel=${pixelAssets}`, '--manifest', v1Fixed, '--out', join(root, 'again-out.json')).status, 0);
    assert.equal(run('diff', v1Fixed, both, '--expect', 'atlas-only').status, 0, 'two writes of the same sheets are the same');

    // The platform rule: a set recorded "any" is checked on any machine, one without a platform only on the manifest's.
    const elsewhere = join(root, 'elsewhere.json');
    writeFileSync(elsewhere, readFileSync(both, 'utf8').replace(/("version": 2,\n  "platform": )"[^"]*"/, '$1"plan9-mips"'));
    c = run('check', '--set', `pixel=${pixelAssets}`, '--manifest', elsewhere, '--out', join(root, 'elsewhere-out.json'));
    assert.equal(c.status, 0, `a pixel set is checked on another platform: ${c.stdout}${c.stderr}`);
    assert.match(c.stdout, /The manifest matches\./);
    c = run('check', '--set', `chromium=${rgbaAssets}`, '--manifest', elsewhere, '--out', join(root, 'elsewhere-out2.json'));
    assert.equal(c.status, 2, 'a Chromium set is not');
    assert.match(c.stderr, /set "chromium" is compared on plan9-mips/);
    c = run('check', '--set', `pixel=${pixelAssets}`, '--set', `chromium=${rgbaAssets}`, '--manifest', elsewhere, '--out', join(root, 'elsewhere-out3.json'));
    assert.equal(c.status, 2, 'asking for both fails as a whole');
    // A change to the pixel set is found anywhere, and the corrected file keeps the manifest's platform and the other set as it was.
    const changedPixels = indexed('pixel-changed', 99);
    c = run('check', '--set', `pixel=${changedPixels}`, '--manifest', elsewhere, '--out', join(root, 'elsewhere-fixed.json'));
    assert.equal(c.status, 1);
    assert.match(c.stdout, /changed: 1\n\s+props\/crate \[pixels\]/);
    const fixedElsewhere = read(join(root, 'elsewhere-fixed.json'));
    assert.equal(fixedElsewhere.platform, 'plan9-mips', 'the corrected manifest keeps the platform of the one it corrects');
    assert.deepEqual(fixedElsewhere.sets.chromium, v2.sets.chromium, 'a set that was not checked is carried forward with its platform');
    assert.equal(fixedElsewhere.sets.pixel.platform, 'any');
    // A set that stops being the same everywhere is a change, told as such.
    put(pixelAssets, 'props/extra.png', image(2, 2, [1, 1, 1, 255]));
    c = run('check', '--set', `pixel=${pixelAssets}`, '--manifest', both, '--out', join(root, 'platform-out.json'));
    assert.equal(c.status, 1);
    assert.match(c.stdout, /Set "pixel": platform any -> of the manifest\./);
    // A version 1 file that holds more than hashes is refused with the schema's words.
    writeFileSync(join(root, 'bad.json'), JSON.stringify({ version: 1, platform: 'x', sets: {}, bogus: 1 }));
    d = run('diff', join(root, 'bad.json'), both);
    assert.equal(d.status, 2);
    assert.match(d.stderr, /bogus/);
  }

  // Test 16: `drop` writes the manifest without the named sets, every other byte the same, and `diff` proves what it did.
  {
    const keep = makeAssets('drop-keep');
    const goneA = makeAssets('drop-gone-a');
    put(goneA, 'extra.png', image(2, 2, [9, 9, 9, 255]));
    const goneB = join(root, 'drop-gone-b');
    put(goneB, 'only.png', image(2, 2, [7, 7, 7, 255]));
    const three = join(root, 'drop-three.json');
    assert.equal(run('write', '--set', `a=${keep}`, '--set', `pixel=${goneA}`, '--set', `pixel-bad=${goneB}`, '--out', three).status, 0);
    const before = read(three);
    const out = join(root, 'drop-out.json');
    const dropped = run('drop', 'pixel', 'pixel-bad', '--manifest', three, '--out', out);
    assert.equal(dropped.status, 0, `${dropped.stdout}${dropped.stderr}`);
    assert.match(dropped.stdout, /Dropped set "pixel" \(3 sheets\)\./);
    assert.match(dropped.stdout, /Dropped set "pixel-bad" \(1 sheet\)\./);
    const after = read(out);
    assert.deepEqual(Object.keys(after.sets), ['a'], 'the named sets are gone');
    assert.deepEqual(after.sets.a, before.sets.a, 'every hash of the set that stays is as it was');
    assert.deepEqual([after.version, after.platform], [before.version, before.platform], 'the version and the platform are unchanged');
    const was = new Set(readFileSync(three, 'utf8').split('\n'));
    const sheetLines = readFileSync(out, 'utf8').split('\n').filter(line => line.includes('"pixels"'));
    assert.equal(sheetLines.length, 2, 'one line per sheet that stays');
    assert.ok(sheetLines.every(line => was.has(line)), 'and each is byte for byte the line it was');
    const d = run('diff', three, out);
    assert.equal(d.status, 1, 'the sets differ');
    assert.match(d.stdout, /Set "pixel" is gone\./);
    assert.match(d.stdout, /Set "pixel-bad" is gone\./);
    assert.match(d.stdout, /0 sheets changed: 0 atlas, 0 pixels, 0 both; 0 added, 4 removed\./, 'only removals, no sheet changed or added');
    // Dropping one set leaves the other; an unknown set and an --out that is the --manifest file are usage errors, and nothing is written.
    const one = join(root, 'drop-one.json');
    assert.equal(run('drop', 'pixel', '--manifest', three, '--out', one).status, 0);
    assert.deepEqual(Object.keys(read(one).sets), ['a', 'pixel-bad']);
    const unknown = run('drop', 'nope', '--manifest', three, '--out', join(root, 'drop-unknown.json'));
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /has no set "nope"/);
    assert.equal(existsSync(join(root, 'drop-unknown.json')), false, 'a refused drop writes nothing');
    const same = run('drop', 'pixel', '--manifest', three, '--out', three);
    assert.equal(same.status, 2);
    assert.match(same.stderr, /--out must not be the --manifest file/);
    assert.equal(read(three).sets.pixel !== undefined, true, 'the manifest it read is untouched');
    assert.equal(run('drop', '--manifest', three, '--out', out).status, 2, 'no set named is a usage error');
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('✅ export manifest checks passed');
