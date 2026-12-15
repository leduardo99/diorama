/**
 * The engine's own helpers follow the pass (VOL-02, EXP-01): a project that turns `maps` on in its lock gets a real normal map from every kind of sheet the engine makes
 * from a stage, with nothing in the sheet's code about passes. The lit fixture (tests/fixtures/lit) has one of each: a character made with `defineCharacter` (four facings),
 * a scenery kit's floor, prop and decal (`defineTileSet`), a scene of them (`defineSceneAsset`) and an effect (`defineEffect`), plus a ball under a soft halo and an
 * opaque flat disc. For each the normal map must differ from the color picture, be valid, and turn: on a round part the left side leans left (x < 0) and the right side
 * right (x > 0). A sheet that cannot answer the pass is refused, naming the sheet and the two ways out, never exported as a map of its colors. Run alone with
 * `npx tsx tests/cli/maps-helpers.test.ts`.
 */

import { emissiveAlpha as fadedAlpha } from '../../apps/cli/render/emissive.js';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { alphaPlaneOf, decodeNormal, edgeOnCells, normalMapIssues } from '@diorama/core/measure';
import { decodePng, type Decoded } from '../../apps/cli/png.js';
import { run } from './helpers';

console.log('🧪 Checking that the helpers of the engine export real normal maps (character, scenery, scene, effect) ...\n');

const LIT = 'tests/fixtures/lit';
const TEMP = `tests/fixtures/zz-maps-helpers-${process.pid}`;
const NEUTRAL = [128, 128, 255];

const png = (file: string): Decoded => decodePng(readFileSync(file));
const atlasOf = (dir: string, sheet: string) => JSON.parse(readFileSync(join(dir, 'assets', `${sheet}.json`), 'utf8')) as { meta: Record<string, any>; frames: Record<string, { x: number; y: number; width: number; height: number }> };

interface Cell { x: number; y: number; width: number; height: number }

/** A sheet's two pictures and its cells. */
function sheetOf(dir: string, name: string) {
  const color = png(join(dir, 'assets', `${name}.png`));
  const normal = png(join(dir, 'assets', `${name}.normal.png`));
  const atlas = atlasOf(dir, name);
  assert.deepEqual([normal.width, normal.height], [color.width, color.height], `${name}: the normal map has the sheet's size`);
  assert.deepEqual(normalMapIssues(normal.pixels, alphaPlaneOf(color.pixels, 4), color.width, color.height, 'y-up'), [], `${name}: the normal map is valid`);
  const px = (image: Decoded, x: number, y: number) => [...image.pixels.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
  return { color, normal, atlas, px, cells: Object.entries(atlas.frames).map(([key, c]) => [key, c] as [string, Cell]) };
}

/** The covered pixels of a cell (alpha 255 in the color picture) whose normal is not the neutral one: the surfaces the map describes. */
function surfaces(sheet: ReturnType<typeof sheetOf>, cell: Cell) {
  const out: { x: number; y: number; n: [number, number, number] }[] = [];
  for (let y = cell.y; y < cell.y + cell.height; y++) {
    for (let x = cell.x; x < cell.x + cell.width; x++) {
      const c = sheet.px(sheet.color, x, y);
      const n = sheet.px(sheet.normal, x, y);
      if (c[3] !== 255 || (n[0] === 128 && n[1] === 128 && n[2] === 255)) continue;
      out.push({ x, y, n: decodeNormal(n[0], n[1], n[2]) as [number, number, number] });
    }
  }
  return out;
}

/** The mean x of the normals on the left and on the right quarter of the surfaces' width: a round part leans left on its left, right on its right. */
function lean(points: { x: number; n: [number, number, number] }[]) {
  const xs = points.map((p) => p.x);
  const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
  const mean = (list: typeof points) => list.reduce((s, p) => s + p.n[0], 0) / Math.max(1, list.length);
  return { left: mean(points.filter((p) => p.x < lo + (hi - lo) / 4)), right: mean(points.filter((p) => p.x > hi - (hi - lo) / 4)), width: hi - lo };
}

/** How many covered pixels of a cell have the color picture's own RGB in the normal map: a map that is the picture. */
function sameAsColor(sheet: ReturnType<typeof sheetOf>, cell: Cell): number {
  let same = 0;
  let covered = 0;
  for (let y = cell.y; y < cell.y + cell.height; y++) {
    for (let x = cell.x; x < cell.x + cell.width; x++) {
      const c = sheet.px(sheet.color, x, y);
      if (c[3] === 0) continue;
      covered++;
      const n = sheet.px(sheet.normal, x, y);
      if (c[0] === n[0] && c[1] === n[1] && c[2] === n[2]) same++;
    }
  }
  return same / Math.max(1, covered);
}

const exported = run(`npm run --silent export -- ${LIT} --no-cache`);
assert.equal(exported.code, 0, `the lit fixture exports:\n${exported.stdout}${exported.stderr}`);
const dir = resolve(LIT);

// The character: four facings, and the maps differ by facing.
{
  const sheet = sheetOf(dir, 'characters/figure/idle');
  assert.equal(sheet.atlas.meta.data.contract, 3);
  assert.equal(sheet.cells.length, 8, 'four facings of two frames');
  for (const [key, cell] of sheet.cells) assert.ok(sameAsColor(sheet, cell) < 0.02, `${key}: the normal map is not the color picture`);
  const turned: Record<string, ReturnType<typeof lean>> = {};
  for (const key of ['S_0', 'W_0', 'N_0', 'E_0']) {
    const cell = sheet.atlas.frames[key];
    const points = surfaces(sheet, cell);
    assert.ok(points.length > 300, `${key}: the character has surfaces in its normal map (${points.length})`);
    turned[key] = lean(points);
  }
  // Facing the camera and facing east: the body is round, so each leans out on both sides.
  for (const key of ['S_0', 'E_0']) assert.ok(turned[key].left < -0.05 && turned[key].right > 0.05, `${key}: the left side leans left (${turned[key].left.toFixed(2)}) and the right side right (${turned[key].right.toFixed(2)})`);
  const cellOf = (key: string) => sheet.atlas.frames[key];
  let differing = 0;
  const [s, e] = [cellOf('S_0'), cellOf('E_0')];
  for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) if (sheet.px(sheet.normal, s.x + x, s.y + y).join() !== sheet.px(sheet.normal, e.x + x, e.y + y).join()) differing++;
  assert.ok(differing > 100, `the facings have normal maps of their own (${differing} pixels differ between S and E)`);
  console.log(`✔ character: 8 cells, S leans ${turned.S_0.left.toFixed(2)} / ${turned.S_0.right.toFixed(2)}, E leans ${turned.E_0.left.toFixed(2)} / ${turned.E_0.right.toFixed(2)}`);
}

// The same character with both arms bent hard: the tube of a bent arm is outside in, in every facing (the share of pixels at the lifted minimum z is only the
// rim, and no cell has an edge-on middle).
{
  const sheet = sheetOf(dir, 'characters/figure/bend');
  assert.equal(sheet.cells.length, 8, 'four facings of two frames');
  for (const [key, cell] of sheet.cells) {
    // The rim and the ink line around it turn away from the viewer, so only the pixels more than 3 away from the picture's edge are judged.
    const points = surfaces(sheet, cell).filter(({ x, y }) => {
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (sheet.px(sheet.color, x + dx, y + dy)[3] === 0) return false;
      return true;
    });
    const lifted = points.filter((p) => p.n[2] < 0.12).length / points.length;
    assert.ok(points.length > 300 && lifted < 0.06, `bend ${key}: the share of pixels at the lifted minimum z is only the rim (${(lifted * 100).toFixed(1)}% of ${points.length})`);
  }
  assert.deepEqual(edgeOnCells(sheet.normal.pixels, sheet.normal.width, sheet.normal.height, sheet.cells.map(([, c]) => c)), [], 'bend: no cell has an edge-on middle');
  console.log('✔ bent arms: every cell outside in');
}

// The ink line round a part has the surface's normal, not the neutral one: a ball's outermost pixels (the contour and the edge between ink and fill) turn away from the
// viewer like the surface beside them, so no ring of light shows on the side that is turned from a light. A flat floor under a part stays neutral.
{
  const sphere = sheetOf(dir, 'props/sphere');
  const [, cell] = sphere.cells[0];
  let ring = 0;
  let flat = 0;
  for (let y = cell.y; y < cell.y + cell.height; y++) {
    for (let x = cell.x; x < cell.x + cell.width; x++) {
      if (sphere.px(sphere.color, x, y)[3] < 128) continue;
      let edge = false;
      for (let dy = -2; dy <= 2 && !edge; dy++) for (let dx = -2; dx <= 2; dx++) if (sphere.px(sphere.color, x + dx, y + dy)[3] === 0) { edge = true; break; }
      if (!edge) continue;
      ring++;
      const n = sphere.px(sphere.normal, x, y);
      if (n[0] === 128 && n[1] === 128 && n[2] === 255) flat++;
    }
  }
  assert.ok(ring > 150, `the ball has an outer ring of ${ring} pixels`);
  assert.ok(flat / ring < 0.02, `the outer ring of the ball is not flat: ${flat} of ${ring} pixels are the neutral normal`);
  console.log(`✔ ink line: ${flat} of the ${ring} outermost pixels of the ball are neutral`);
}

// The scenery kit: a round prop turns, a floor is neutral (flat), a decal has the normal of the floor it lies on.
{
  const boulder = sheetOf(dir, 'pieces/boulder');
  const [, cell] = boulder.cells[0];
  assert.ok(sameAsColor(boulder, cell) < 0.02, 'boulder: the normal map is not the color picture');
  const turn = lean(surfaces(boulder, cell));
  assert.ok(turn.left < -0.3 && turn.right > 0.3, `boulder: left ${turn.left.toFixed(2)}, right ${turn.right.toFixed(2)}`);

  const slab = sheetOf(dir, 'pieces/slab');
  for (const [key, c] of slab.cells) {
    for (let y = c.y; y < c.y + c.height; y++) for (let x = c.x; x < c.x + c.width; x++) {
      if (slab.px(slab.color, x, y)[3] === 0) continue;
      assert.deepEqual(slab.px(slab.normal, x, y).slice(0, 3), NEUTRAL, `slab ${key}: a flat floor is neutral where it draws, not its color`);
    }
  }
  assert.ok(sameAsColor(slab, slab.cells[0][1]) === 0, 'slab: and not the color picture');

  const disc = sheetOf(dir, 'pieces/disc');
  const dpoints = surfaces(disc, disc.cells[0][1]);
  assert.ok(dpoints.length > 50, `disc: a decal lying on the floor has a normal map (${dpoints.length} pixels)`);
  const [dx, dy] = [0, 1].map((i) => dpoints.reduce((s, p) => s + p.n[i], 0) / dpoints.length);
  assert.ok(Math.abs(dx) < 0.05 && dy > 0.4, `disc: it has the normal of the floor, up the screen (${dx.toFixed(2)}, ${dy.toFixed(2)})`);
  assert.ok(sameAsColor(disc, disc.cells[0][1]) < 0.02, 'disc: not the color picture');
  console.log(`✔ scenery: boulder leans ${turn.left.toFixed(2)} / ${turn.right.toFixed(2)}, floor neutral, decal normal (${dx.toFixed(2)}, ${dy.toFixed(2)})`);
}

// The scene: the pieces keep their occlusion (the ball hides the middle of the disc), and the floor is neutral.
{
  const yard = sheetOf(dir, 'scenes/yard');
  const whole: Cell = { x: 0, y: 0, width: yard.color.width, height: yard.color.height };
  assert.ok(sameAsColor(yard, whole) < 0.02, 'yard: the normal map is not the color picture');
  const discNormal = sheetOf(dir, 'pieces/disc');
  const reference = surfaces(discNormal, discNormal.cells[0][1])[0].n;
  const isDisc = (n: number[]) => Math.hypot(n[0] - reference[0], n[1] - reference[1], n[2] - reference[2]) < 0.03;
  const points = surfaces(yard, whole);
  const ball = points.filter((p) => !isDisc(p.n));
  const ring = points.filter((p) => isDisc(p.n));
  assert.ok(ball.length > 60 && ring.length > 40, `yard: the ball (${ball.length} pixels) and the disc around it (${ring.length}) are both in the map`);
  const turn = lean(ball);
  assert.ok(turn.left < -0.3 && turn.right > 0.3, `yard: the ball turns inside the scene (${turn.left.toFixed(2)}, ${turn.right.toFixed(2)})`);
  // The ball is in front of the disc: no pixel of the disc's flat normal inside the ball's own pixels' bounds.
  const [minX, maxX] = [Math.min(...ball.map((p) => p.x)), Math.max(...ball.map((p) => p.x))];
  const cx = (minX + maxX) / 2;
  const cy = ball.reduce((s, p) => s + p.y, 0) / ball.length;
  assert.ok(!isDisc(yard.px(yard.normal, Math.round(cx), Math.round(cy)).slice(0, 3).map((v) => (v / 255) * 2 - 1)), 'yard: at the ball\'s centre the ball\'s normal is kept, not the disc\'s lying under it');
  const ballNormal = decodeNormal(...(yard.px(yard.normal, Math.round(cx), Math.round(cy)).slice(0, 3) as [number, number, number]));
  assert.ok(ballNormal[2] > 0.85 && Math.abs(ballNormal[1]) < 0.4, `yard: and it faces the viewer there (${ballNormal.map((v: number) => v.toFixed(2))})`);
  // Nothing of the color picture's tone (the floor's grey) leaks into the map: outside the pieces, the floor is neutral.
  let off = 0;
  for (let y = 0; y < yard.color.height; y++) for (let x = 0; x < yard.color.width; x++) {
    const alpha = yard.px(yard.color, x, y)[3];
    if (alpha === 0) continue;
    const n = yard.px(yard.normal, x, y);
    if (n[0] === 128 && n[1] === 128 && n[2] === 255) continue;
    // A pixel at the edge of a piece that the picture draws at half or more takes the normal of the surface beside it (the ink line has the piece's normal).
    if (alpha >= 128 && alpha < 255) continue;
    if (!points.some((p) => p.x === x && p.y === y)) off++;
  }
  assert.equal(off, 0, 'yard: every covered pixel is a surface or neutral');
  console.log(`✔ scene: ball ${ball.length} px (leans ${turn.left.toFixed(2)} / ${turn.right.toFixed(2)}) over a disc of ${ring.length} px, floor neutral`);
}

// The effect.
{
  const pulse = sheetOf(dir, 'fx/pulse');
  for (const [key, cell] of pulse.cells) {
    assert.ok(sameAsColor(pulse, cell) < 0.02, `pulse ${key}: not the color picture`);
    const turn = lean(surfaces(pulse, cell));
    assert.ok(turn.left < -0.3 && turn.right > 0.3, `pulse ${key}: it turns (${turn.left.toFixed(2)}, ${turn.right.toFixed(2)})`);
  }
  console.log('✔ effect: both frames turn');
}

// A soft translucent drawing over a surface does not erase its normals; an opaque flat one hides them.
{
  const halo = sheetOf(dir, 'props/halo');
  const sphere = sheetOf(dir, 'props/sphere');
  const cell = halo.cells[0][1];
  let same = 0;
  let different = 0;
  let spread = 0;
  const neutralInHalo: number[] = [];
  for (let y = cell.y; y < cell.y + cell.height; y++) {
    for (let x = cell.x; x < cell.x + cell.width; x++) {
      const h = halo.px(halo.normal, x, y).join();
      const s = sphere.px(sphere.normal, x, y).join();
      if (h === s) same++;
      else if (s === NEUTRAL.join() + ',255' && halo.px(halo.color, x, y)[3] >= 128) spread++; // the ink line under the glow, which the picture now draws at half or more: it takes the ball's normal
      else {
        different++;
        neutralInHalo.push(x, y);
      }
    }
  }
  assert.ok(same > 20000, `halo: under the soft halo the ball's normals are the ball's own (${same} pixels equal the plain ball's)`);
  assert.ok(different > 40 && different < 900, `halo: only the opaque disc changes the map (${different} pixels)`);
  for (let i = 0; i < neutralInHalo.length; i += 2) assert.deepEqual(halo.px(halo.normal, neutralInHalo[i], neutralInHalo[i + 1]).slice(0, 3), NEUTRAL, 'halo: where the opaque disc is, the map is flat (neutral)');
  console.log(`✔ translucent: ${same} pixels keep the ball's normals under the halo, the opaque disc hides ${different}`);

  // The halo is a gradient of the emissive token, alpha 0.5 to 0: its emissive map follows it as it was drawn, with no holes, an alpha that falls to 0 at the alpha floor (no disc with an edge) and
  // an opaque pixel unchanged; the opaque ball and disc are not in it.
  const emissive = png(join(dir, 'assets', 'props', 'halo.emissive.png'));
  const color = halo.color;
  // The ball is the opaque part of the picture: its centroid and its reach tell the halo (outside it) from the ball's own soft edge.
  let [cx, cy, opaque] = [0, 0, 0];
  for (let i = 0; i < color.width * color.height; i++) {
    if (color.pixels[i * 4 + 3] === 255) {
      cx += i % color.width;
      cy += Math.floor(i / color.width);
      opaque++;
    }
  }
  [cx, cy] = [cx / opaque, cy / opaque];
  const reach = Math.sqrt(opaque / Math.PI) + 6;
  let soft = 0;
  let holes = 0;
  let lit = 0;
  for (let i = 0; i < color.width * color.height; i++) {
    const a = color.pixels[i * 4 + 3];
    const e = emissive.pixels[i * 4 + 3];
    if (e > 0) {
      lit++;
      assert.equal(e, fadedAlpha(a), 'an emissive pixel has the color picture\'s alpha faded to 0 at the floor');
      assert.ok(a > 24 && a < 255, `only the soft part of the halo glows (alpha ${a})`);
    }
    if (a > 24 && a < 255 && Math.hypot((i % color.width) - cx, Math.floor(i / color.width) - cy) > reach) {
      soft++;
      if (e === 0) holes++;
    }
  }
  assert.ok(lit > 2000, `the halo is in the emissive map (${lit} pixels)`);
  // Going out from the glow's middle along its row of centroid, the emissive alpha never grows, and its last step to zero is a few levels at most.
  {
    const row = Math.round(cy);
    let previous = -1;
    let biggest = 0;
    let outerStep = 0;
    for (let x = Math.round(cx) + Math.round(reach); x < color.width; x++) {
      const e = emissive.pixels[(row * color.width + x) * 4 + 3];
      if (previous >= 0) {
        assert.ok(e <= previous + 0, `the emissive alpha falls going out (x ${x}: ${previous} then ${e})`);
        biggest = Math.max(biggest, previous - e);
        if (e === 0 && previous > 0) outerStep = previous;
      }
      previous = e;
    }
    assert.ok(biggest <= 6, `no hard step in the glow: the biggest step on the row is ${biggest}`);
    assert.ok(outerStep <= 4, `the outer edge of the glow ends from ${outerStep}, not from a disc`);
  }
  // An opaque pixel of the picture that matches keeps 255 (the lamp and the sphere of the same project show it in atlas-maps).
  assert.ok(soft > 1500 && holes / soft < 0.01, `the soft glow has no holes: ${holes} of its ${soft} pixels are missing`);
  console.log(`✔ soft glow: ${lit} emissive pixels, ${holes} of ${soft} soft pixels missing`);
}

// A sheet that cannot answer the pass is refused, naming the sheet and the two ways out.
try {
  cpSync(LIT, TEMP, { recursive: true, filter: (from) => !/(^|\/)(assets|\.diorama|review)(\/|$)/.test(from) });
  writeFileSync(join(TEMP, 'src', 'flatbad.ts'), `import { defineAsset } from '@diorama/core';
import { Polygon } from '@diorama/draw';
import { Frame3, Round, Stage, vec3 } from '@diorama/volume';
import { CAMERA, PALETTES, VOLUMES } from './theme';

/** An icon drawn by hand with no stage: it has no volume, so it has no normal map to give. */
export const icon = defineAsset({
  width: 64,
  height: 64,
  scale: 2,
  pivot: { x: 32, y: 32 },
  data: { role: 'icon' },
  render({ ctx }) {
    Polygon.star(5, 24, 11, { cx: 32, cy: 32 }).fill(ctx, PALETTES.glow);
  },
});

/** A volume sheet that draws its stage in color only, as sheets did before maps: its map would be its picture. */
export const colorOnly = defineAsset({
  width: 96,
  height: 96,
  scale: 2,
  pivot: { x: 48, y: 72 },
  data: { role: 'prop' },
  render({ ctx }) {
    const stage = new Stage(CAMERA.at({ x: 48, y: 72 }));
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 20), Math.PI / 2), 20, 20, 20), VOLUMES.clay);
    stage.draw(ctx);
  },
});

/** The same icon with the way out taken: it says it has no maps. */
export const iconOut = defineAsset({
  width: 64,
  height: 64,
  scale: 2,
  pivot: { x: 32, y: 32 },
  maps: false,
  data: { role: 'icon' },
  render({ ctx }) {
    Polygon.star(5, 24, 11, { cx: 32, cy: 32 }).fill(ctx, PALETTES.glow);
  },
});
`);
  for (const [sheet, name] of [['icons/star', 'icon'], ['props/colorbad', 'colorOnly'], ['icons/staroff', 'iconOut']]) {
    mkdirp(join(TEMP, 'sheets', sheet.split('/')[0]));
    writeFileSync(join(TEMP, 'sheets', `${sheet}.ts`), `export { ${name} as default } from '../../src/flatbad';\n`);
  }
  const refused = run(`npm run --silent export -- ${TEMP} --no-cache`);
  const out = `${refused.stdout}${refused.stderr}`;
  assert.notEqual(refused.code, 0, `the export fails when a sheet cannot answer the pass:\n${out}`);
  for (const sheet of ['icons/star', 'props/colorbad']) {
    const line = out.split('\n').filter((l) => l.includes(sheet)).join('\n');
    assert.match(out, new RegExp(`${sheet}\\.ts was asked for a normal map and its render did not answer the pass`), `the message names ${sheet}:\n${out}`);
    assert.ok(line.length > 0);
  }
  assert.match(out, /stage\.draw\(ctx, context\)/, 'it names the first way out');
  assert.match(out, /maps: false/, 'and the second');
  assert.ok(!existsSync(join(TEMP, 'assets', 'icons', 'star.normal.png')) && !existsSync(join(TEMP, 'assets', 'props', 'colorbad.normal.png')), 'no map of colors was written for them');
  // The sheet that took the way out, and every good sheet, exported.
  assert.ok(existsSync(join(TEMP, 'assets', 'icons', 'staroff.png')) && !existsSync(join(TEMP, 'assets', 'icons', 'staroff.normal.png')), 'maps: false is the way out');
  assert.ok(existsSync(join(TEMP, 'assets', 'characters', 'figure', 'idle.normal.png')), 'the other sheets of the project exported with their maps');
  console.log('✔ refusal: a sheet that does not answer the pass fails by name, with the two ways out');
} finally {
  rmSync(TEMP, { recursive: true, force: true });
}

console.log('\n✅ maps-helpers checks passed');

function mkdirp(path: string) {
  run(`mkdir -p ${path}`);
}
