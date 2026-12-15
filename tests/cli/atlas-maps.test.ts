/**
 * Atlas contract 3 (ARCH-05, EXP-01, VOL-02, D-14, D-28, D-45): a volume sheet that carries maps exports `<sheet>.normal.png` and `<sheet>.emissive.png` with the color
 * sheet's size and cells, lists them in `meta.maps`, and is stamped `meta.data.contract: 3`; every sheet without maps keeps the atlas and the pixels it had. The lit fixture
 * (tests/fixtures/lit) is exported through the real command, and the runtime reads what came out. Run alone with `npx tsx tests/cli/atlas-maps.test.ts`.
 */

import { emissiveAlpha as fadedAlpha } from '../../apps/cli/render/emissive.js';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { alphaPlaneOf, isEmissiveMatch, normalMapIssues } from '@diorama/core/measure';
import { manifestSchema, parseAtlas, parseJson } from '@diorama/schema';
import { CONTRACT, mapPath, mapsOf, readSheet } from '@diorama/runtime';
import { decodePng, type Decoded } from '../../apps/cli/png.js';
import { hashAssets, toManifest } from '../../apps/cli/sheet-hash.js';
import { MAPS_CONTRACT } from '../../apps/cli/render/maps.js';
import { isMapImage } from '../../apps/cli/trim.js';
import { run } from './helpers';

console.log('🧪 Checking the maps of atlas contract 3 (normal and emissive, the atlas, the runtime) ...\n');

const LIT = 'tests/fixtures/lit';
const TEMP = `tests/fixtures/zz-atlas-maps-${process.pid}`;

const png = (file: string): Decoded => decodePng(readFileSync(file));
const atlasOf = (dir: string, sheet: string) => JSON.parse(readFileSync(join(dir, 'assets', `${sheet}.json`), 'utf8')) as { meta: Record<string, any>; frames: Record<string, any> };
const exportProject = (dir: string, extra = '') => run(`npm run --silent export -- ${dir} ${extra}`);

// The exporter's number and the runtime's are one.
assert.equal(MAPS_CONTRACT, CONTRACT, 'a sheet with maps is stamped with the contract the runtime reads');
assert.equal(CONTRACT, 3);

// Tests 1 and 2: the lit fixture.
{
  const exported = exportProject(LIT, '--no-cache');
  assert.equal(exported.code, 0, `the lit fixture exports:\n${exported.stdout}${exported.stderr}`);
  const dir = resolve(LIT);

  const sphere = png(join(dir, 'assets/props/sphere.png'));
  const normal = png(join(dir, 'assets/props/sphere.normal.png'));
  assert.deepEqual([normal.width, normal.height, normal.channels], [sphere.width, sphere.height, 4], 'the normal map has the color sheet\'s size, in RGBA');
  const sphereAtlas = atlasOf(dir, 'props/sphere');
  assert.deepEqual(sphereAtlas.meta.maps, { normal: { image: 'sphere.normal.png', convention: 'y-up', encoding: 'rgb8' } }, 'the sphere lists its normal map and nothing glows, so no emissive map (D-45: y-up)');
  assert.equal(sphereAtlas.meta.data.contract, 3, 'and is stamped contract 3');
  assert.equal(sphereAtlas.meta.data.role, 'prop', 'the sheet\'s own data is kept');
  assert.deepEqual(normalMapIssues(normal.pixels, alphaPlaneOf(sphere.pixels, 4), sphere.width, sphere.height, sphereAtlas.meta.maps.normal.convention), [], 'the exported normal map is valid (unit length, z above 0, neutral outside)');
  assert.ok(!existsSync(join(dir, 'assets/props/sphere.emissive.png')), 'a sheet with nothing that glows has no emissive map');
  assert.ok(parseAtlas(JSON.stringify(sphereAtlas), 'sphere.json').ok, 'the strict schema accepts the atlas');

  // The lamp's emissive map holds the bulb and nothing else.
  const lamp = png(join(dir, 'assets/props/lamp.png'));
  const emissive = png(join(dir, 'assets/props/lamp.emissive.png'));
  assert.deepEqual([emissive.width, emissive.height], [lamp.width, lamp.height], 'the emissive map has the color sheet\'s size');
  const lock = JSON.parse(readFileSync(join(dir, 'style.lock.json'), 'utf8')) as { palette: { tokens: Record<string, string> } };
  const glow = lock.palette.tokens.glow;
  const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  let lit = 0;
  for (let i = 0; i < emissive.width * emissive.height; i++) {
    const at = i * 4;
    if (emissive.pixels[at + 3] === 0) {
      assert.deepEqual([emissive.pixels[at], emissive.pixels[at + 1], emissive.pixels[at + 2]], [0, 0, 0], 'a pixel that does not glow is transparent black');
      continue;
    }
    lit++;
    assert.ok(isEmissiveMatch([emissive.pixels[at], emissive.pixels[at + 1], emissive.pixels[at + 2]], rgb(glow), lamp.pixels[at + 3]), `an emissive pixel is the token's color (${glow})`);
    assert.equal(emissive.pixels[at + 3], fadedAlpha(lamp.pixels[at + 3]), 'with the color picture\'s alpha, faded to 0 at the alpha floor (an opaque pixel unchanged)');
  }
  assert.ok(lit > 200, `the bulb is in the emissive map (${lit} pixels)`);
  const lampAtlas = atlasOf(dir, 'props/lamp');
  assert.deepEqual(Object.keys(lampAtlas.meta.maps), ['normal', 'emissive'], 'the lamp lists both maps');
  assert.equal(lampAtlas.meta.maps.emissive.image, 'lamp.emissive.png');

  // Test 4 (reading): the runtime reads contract 3, and the map's path.
  const sheet = readSheet('props/lamp', lampAtlas);
  assert.deepEqual(sheet.warnings, [], 'the runtime reads what the exporter wrote, with no warning');
  assert.equal(mapsOf(sheet.atlas!)!.normal!.convention, 'y-up', 'the convention is read');
  assert.equal(mapPath('props/lamp', mapsOf(sheet.atlas!)!.emissive!.image), 'props/lamp.emissive.png', 'a map is found beside its atlas');

  // The maps are not assets of their own.
  const files = new Set(['props/lamp.json', 'props/lamp.normal.png', 'props/lamp.emissive.png', 'props/lamp.normal.1.png']);
  assert.ok(isMapImage('props/lamp.normal.png', (rel) => files.has(rel)) && isMapImage('props/lamp.emissive.png', (rel) => files.has(rel)) && isMapImage('props/lamp.normal.1.png', (rel) => files.has(rel)), 'a map file is told from an asset');
  assert.ok(!isMapImage('props/lamp.png', (rel) => files.has(rel)) && !isMapImage('props/other.normal.png', (rel) => files.has(rel)), 'a sheet and a file with no atlas beside it are assets');
  const checked = run(`npm run --silent check -- ${LIT} --strict`);
  assert.equal(checked.code, 0, `the maps are no orphan assets, and the lock holds no finding:\n${checked.stdout}${checked.stderr}`);

  // A second export is served from the cache and writes the same bytes, maps included.
  const before = ['props/sphere.png', 'props/sphere.normal.png', 'props/lamp.png', 'props/lamp.normal.png', 'props/lamp.emissive.png', 'props/lamp.json'].map((f) => [f, readFileSync(join(dir, 'assets', f))] as const);
  rmSync(join(dir, 'assets'), { recursive: true, force: true });
  const again = exportProject(LIT);
  assert.equal(again.code, 0, `the cached export runs:\n${again.stdout}${again.stderr}`);
  for (const [f, bytes] of before) assert.ok(bytes.equals(readFileSync(join(dir, 'assets', f))), `${f} is the same after a re-export`);
}

// Tests 3 and 4: a trimmed sheet with facings, a sheet that opts out, and the lock that stops asking.
try {
  cpSync(LIT, TEMP, { recursive: true, filter: (from) => !/(^|\/)(assets|\.diorama|review)(\/|$)/.test(from) });
  writeFileSync(join(TEMP, 'src', 'strip.ts'), `import { defineAsset } from '@diorama/core';
import { Frame3, Round, Stage, vec3 } from '@diorama/volume';
import { CAMERA, VOLUMES } from './theme';

const PROP = { width: 96, height: 96, scale: 2, pivot: { x: 48, y: 72 }, data: { role: 'prop' } } as const;

/** Four facings of two frames: a ball that grows, so every cell trims to a rectangle of its own. */
export const strip = defineAsset({
  ...PROP,
  frames: 2,
  directions: 4,
  render({ ctx, pass, facing = Math.PI / 2, frameIndex }) {
    const stage = new Stage(CAMERA.at(PROP.pivot));
    const r = 14 + 6 * frameIndex;
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, r), facing), r, r, r), VOLUMES.clay);
    stage.draw(ctx, { pass });
  },
});

/** The same, with maps off: a sheet that is not drawn for lighting says so. */
export const flat = defineAsset({
  ...PROP,
  maps: false,
  render({ ctx, pass, facing = Math.PI / 2 }) {
    const stage = new Stage(CAMERA.at(PROP.pivot));
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 20), facing), 20, 20, 20), VOLUMES.clay);
    stage.draw(ctx, { pass });
  },
});
`);
  writeFileSync(join(TEMP, 'sheets', 'props', 'strip.ts'), "export { strip as default } from '../../src/strip';\n");
  writeFileSync(join(TEMP, 'sheets', 'props', 'flat.ts'), "export { flat as default } from '../../src/strip';\n");

  const exported = exportProject(TEMP, '--trim --no-cache');
  assert.equal(exported.code, 0, `the trimmed export runs:\n${exported.stdout}${exported.stderr}`);
  const dir = resolve(TEMP);
  const atlas = atlasOf(dir, 'props/strip');
  assert.equal(atlas.meta.trimmed, true);
  const color = png(join(dir, 'assets/props/strip.png'));
  const normal = png(join(dir, 'assets/props/strip.normal.png'));
  assert.deepEqual([normal.width, normal.height], [color.width, color.height], 'the trimmed normal map has the trimmed color page\'s size');
  assert.deepEqual(normalMapIssues(normal.pixels, alphaPlaneOf(color.pixels, 4), color.width, color.height, 'y-up'), [], 'cut with the color\'s rectangles, the map is valid: every drawn pixel has its normal, every other is neutral, the gaps too');
  assert.deepEqual(atlas.meta.maps.normal.image, 'strip.normal.png');
  const cells = Object.values(atlas.frames) as { x: number; y: number; width: number; height: number }[];
  assert.ok(cells.length === 8 && cells.some((c) => c.width !== cells[0].width), 'the frames were cut to different rectangles');
  // The center of a frame is a normal that faces the viewer, and the gap between frames is the neutral normal.
  const at = (image: Decoded, x: number, y: number) => [...image.pixels.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
  const cell = cells[0];
  assert.deepEqual(at(color, cell.x + (cell.width >> 1), cell.y + (cell.height >> 1)).slice(3), [255], 'the middle of a frame is drawn');
  const mid = at(normal, cell.x + (cell.width >> 1), cell.y + (cell.height >> 1));
  assert.ok(mid[0] > 100 && mid[0] < 156 && mid[2] > 200, `and its normal faces the viewer (${mid.slice(0, 3)})`);

  // A sheet that declares `maps: false` carries none and is not stamped.
  const flat = atlasOf(dir, 'props/flat');
  assert.equal(flat.meta.maps, undefined, 'maps: false gives no maps field');
  assert.deepEqual(flat.meta.data, { role: 'prop' }, 'and no contract stamp: the atlas is what it always was');
  assert.ok(!existsSync(join(dir, 'assets/props/flat.normal.png')), 'and no map file');

  // --no-json: a map is named in the atlas, so a sheet that carries one cannot be exported without it.
  const noJson = exportProject(TEMP, '--no-json --no-cache props/strip');
  assert.notEqual(noJson.code, 0, 'a sheet with maps refuses --no-json');
  assert.match(`${noJson.stdout}${noJson.stderr}`, /carries maps/, 'and says why');

  // The lock stops asking: the next export removes the maps an earlier one left, and the atlas goes back to what a sheet without maps has.
  const lockFile = join(TEMP, 'style.lock.json');
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  delete lock.maps;
  writeFileSync(lockFile, JSON.stringify(lock, null, 2));
  const plain = exportProject(TEMP, '--trim --no-cache');
  assert.equal(plain.code, 0, `the export without maps runs:\n${plain.stdout}${plain.stderr}`);
  assert.ok(!existsSync(join(dir, 'assets/props/strip.normal.png')) && !existsSync(join(dir, 'assets/props/strip.emissive.png')), 'the maps of an earlier export are removed');
  const bare = atlasOf(dir, 'props/strip');
  assert.equal(bare.meta.maps, undefined, 'the atlas lists no maps');
  assert.equal(bare.meta.data.contract, undefined, 'and carries no contract stamp (D-45)');
  assert.ok(parseAtlas(JSON.stringify(bare), 'strip.json').ok);
} finally {
  rmSync(TEMP, { recursive: true, force: true });
}

// Test 4: the runtime reads contract 3, still reads 1 and 2, and an atlas newer than CONTRACT still warns.
{
  const meta = { mode: 'strip', width: 16, height: 16, scale: 1, format: 'png', image: 'a.png' };
  const maps = { normal: { image: 'a.normal.png', convention: 'y-up', encoding: 'rgb8' }, emissive: { image: 'a.emissive.png' } };
  const three = readSheet('x/a', { meta: { ...meta, maps, data: { role: 'prop', contract: 3 } }, frames: {} });
  assert.deepEqual(three.warnings, [], 'contract 3 is read with no warning');
  assert.deepEqual(mapsOf(three.atlas!), maps, 'with its maps and the convention');
  assert.equal(mapsOf(readSheet('x/a', { meta, frames: {} }).atlas!), null, 'a sheet with no maps has none');
  assert.deepEqual(readSheet('x/a', { meta: { ...meta, lockHash: 'a'.repeat(64), filter: 'nearest', padding: 1, data: { role: 'prop', contract: 2 } }, frames: {} }).warnings, [], 'contract 2 is read as before');
  assert.deepEqual(readSheet('x/a', { meta: { ...meta, data: { role: 'prop' } }, frames: {} }).warnings, [], 'and so is contract 1, which names none');
  assert.match(readSheet('x/a', { meta: { ...meta, data: { role: 'prop', contract: 4 } }, frames: {} }).warnings[0], /written for contract 4, read as contract 3/, 'a newer one is read with a warning');
  // T-03-34: a path that leaves the atlas's folder is refused by the runtime and by the strict schema.
  for (const image of ['../secret.png', '/etc/passwd', 'a/../../b.png', 'C:\\x.png', 'https://x.test/a.png', 'a\\b.png', '']) {
    const bad = { meta: { ...meta, maps: { normal: { image, convention: 'y-up', encoding: 'rgb8' } }, data: { role: 'prop', contract: 3 } }, frames: {} };
    assert.throws(() => readSheet('x/a', bad), /meta\.maps/, `the runtime refuses the map path "${image}"`);
    assert.ok(!parseAtlas(JSON.stringify(bad), 'a.json').ok, `and so does the schema`);
  }
  assert.throws(() => readSheet('x/a', { meta: { ...meta, maps: { normal: { image: 'a.png', encoding: 'rgb8' } } }, frames: {} }), /convention is missing/, 'a normal map says which way its Y runs');
  assert.ok(!parseAtlas(JSON.stringify({ meta: { ...meta, maps: { depth: { image: 'a.png' } } }, frames: {} }), 'a.json').ok, 'and the schema knows two maps only');
}

// Test 5: a project that asks for no maps exports as it did. The atlases are compared with the committed manifest on every machine (their hashes are of canonical
// JSON); the pixels only on the machine the manifest was made on, because Chromium draws a little differently on each platform.
{
  const exported = exportProject('tests/fixtures/primitives', '--no-cache');
  assert.equal(exported.code, 0, `the synthetic fixtures export:\n${exported.stdout}${exported.stderr}`);
  const read = parseJson(readFileSync(resolve('tests/gate/exports-manifest.json'), 'utf8'), manifestSchema, 'exports-manifest.json');
  assert.ok(read.ok, 'the committed manifest is read');
  const manifest = toManifest(read.value);
  const committed = manifest.sets.synthetic.sheets;
  const current = hashAssets(resolve('tests/fixtures/primitives/assets'));
  assert.deepEqual(Object.keys(current).sort(), Object.keys(committed).sort(), 'the same sheets: no map file appears beside a sheet that has none');
  for (const [key, hash] of Object.entries(current)) {
    assert.equal(hash.atlas, committed[key].atlas, `${key}: the atlas is the committed one, byte for byte once canonical`);
    if (manifest.platform === `${process.platform}-${process.arch}`) assert.equal(hash.pixels, committed[key].pixels, `${key}: the pixels are the committed ones`);
  }
}

console.log('✅ atlas-maps checks passed');
