/**
 * The volume engine renders a sheet's pieces in three passes (VOL-02, D-13): the color picture, the normal map (a unit normal in camera space in each
 * pixel, the neutral normal where nothing is) and the id map (each part one flat color), through the same pieces, so depth and occlusion match. The pure
 * parts run first (the encoding, the id table, the validity measure); the rest exports a temporary project whose sheets draw in each pass (the exporter
 * hands a sheet no pass yet, so a sheet asks its stage for one) and reads the pixels back. Run alone with `npx tsx tests/engine/volume-passes.test.ts`.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeNormal, normalMapIssues, textureMemoryOf, alphaPlaneOf } from '@diorama/core/measure';
import { rampStepFor } from '@diorama/draw';
import { MAX_ID_PARTS, Camera, Frame3, NEUTRAL_NORMAL, Round, Solid, cameraNormal, encodeNormal, finishNormalMap, UNANSWERED_NORMAL, idColorOf, partOfIdColor, vec3 } from '@diorama/volume';
import { decodePng } from '../../apps/cli/png.js';
import { run } from '../cli/helpers';

console.log('🧪 Checking the normal and id passes of the volume engine ...\n');

// The encoding: (n * 0.5 + 0.5) * 255, and a surface the viewer sees never decodes to z <= 0.
for (let ix = -10; ix <= 10; ix++) {
  for (let iy = -10; iy <= 10; iy++) {
    for (const z of [1, 0.5, 0.1, 0.02, 0, -0.3]) {
      const len = Math.hypot(ix, iy, z);
      if (len === 0) continue;
      const [r, g, b] = encodeNormal(vec3(ix / len, iy / len, z / len));
      const [x, y, zz] = decodeNormal(r, g, b);
      assert.ok(Math.abs(Math.hypot(x, y, zz) - 1) <= 0.02, `${ix},${iy},${z} decodes to a unit normal`);
      assert.ok(zz > 0, `${ix},${iy},${z} decodes to z > 0`);
    }
  }
}
assert.deepEqual(encodeNormal(vec3(0, 0, 1)), [...NEUTRAL_NORMAL].map((v, i) => (i === 2 ? 255 : v)), 'the normal that faces the viewer is the neutral bytes 128,128,255');
assert.ok(encodeNormal(vec3(0, 1, 0))[1] > 250, 'y-up: a normal up the screen has a high green');
assert.ok(encodeNormal(vec3(0, 0.6, 0.8), 'y-up')[1] > 128 && encodeNormal(vec3(0, 0.6, 0.8), 'y-down')[1] < 128, 'y-down flips green');

// The id table: a fixed color for each part, no two alike, never black, and the inverse finds the part again.
const seen = new Set<string>();
for (let k = 0; k < MAX_ID_PARTS; k++) {
  const [r, g, b] = idColorOf(k);
  assert.ok(r + g + b > 0, `part ${k} is not black`);
  assert.ok(!seen.has(`${r},${g},${b}`), `part ${k} has a color of its own`);
  seen.add(`${r},${g},${b}`);
  assert.equal(partOfIdColor(r, g, b), k, `part ${k} reads back from its color`);
}
assert.equal(partOfIdColor(0, 0, 0), -1, 'black is the background, no part');
assert.equal(partOfIdColor(1, 2, 3), -1, 'a color that is not in the table is no part');
assert.throws(() => idColorOf(MAX_ID_PARTS), /no id color/, 'a stage has a limit of parts');
let apart = 255;
for (let a = 0; a < 16; a++) for (let b = a + 1; b < 16; b++) apart = Math.min(apart, Math.max(...idColorOf(a).map((v, i) => Math.abs(v - idColorOf(b)[i]))));
assert.ok(apart >= 34, `the first 16 parts are well apart in color (at least ${apart})`);

// The validity measure (Test 4): a hand-made map with one of each fault, and the memory of a sheet.
{
  const w = 4;
  const h = 2;
  const map = new Uint8Array(w * h * 4);
  const alpha = new Uint8Array(w * h).fill(255);
  const set = (x: number, y: number, rgb: number[]) => map.set([...rgb, 255], (y * w + x) * 4);
  for (let i = 0; i < w * h; i++) set(i % w, Math.floor(i / w), [128, 128, 255]);
  set(1, 0, [128, 128, 128]); // length 0.007: no surface
  set(2, 0, [128, 128, 0]); // a unit normal that faces away
  alpha[7] = 0; // the last pixel is outside the picture ...
  set(3, 1, [200, 40, 255]); // ... and holds a normal
  const issues = normalMapIssues(map, alpha, w, h, 'y-up');
  assert.deepEqual(issues.map((i) => i.code).sort(), ['not-neutral', 'not-unit', 'z-not-positive'], 'one problem of each kind');
  const at = (code: string) => issues.find((i) => i.code === code)!;
  assert.deepEqual([at('not-unit').x, at('not-unit').y], [1, 0], 'a zero-length normal is located');
  assert.deepEqual([at('z-not-positive').x, at('z-not-positive').y], [2, 0], 'a normal with z < 0 is located');
  assert.deepEqual([at('not-neutral').x, at('not-neutral').y], [3, 1], 'a normal outside the mask is located');
  assert.match(at('not-neutral').message, /pixel 3,1/, 'and the message names the pixel');
  assert.deepEqual(normalMapIssues(finishNormalMap(new Uint8Array(w * h * 4).fill(0), new Uint8Array(w * h).fill(0)), new Uint8Array(w * h), w, h, 'y-down'), [], 'a map of nothing is valid');
  assert.deepEqual(normalMapIssues(map, alpha, w, h, undefined).map((i) => i.code).includes('convention'), true, 'a map with no convention flag is refused');
  assert.deepEqual(normalMapIssues(new Uint8Array(4), alpha, w, h, 'y-up').map((i) => i.code), ['size'], 'a map of another size is refused');
  assert.equal(textureMemoryOf(1024, 1024, 0), 4 * 1024 * 1024, 'a sheet is width x height x 4 bytes');
  assert.equal(textureMemoryOf(1024, 1024, 2), 12 * 1024 * 1024, 'and again for each map');
}

// The geometry the pass writes is the geometry the shading reads: a face's normal in camera space and back.
{
  const cam = new Camera({ tilt: 48, heightBoost: 1.2 });
  const view = cam.viewDir;
  const up = vec3(0, -view.z, view.y);
  const n = cameraNormal(cam, vec3(0, 0, 1));
  assert.ok(Math.abs(n.x) < 1e-9 && n.y > 0 && n.z > 0, 'a face turned up reads as up the screen and towards the viewer');
  assert.ok(Math.abs(n.y - up.z) < 1e-9 && Math.abs(n.z - view.z) < 1e-9, 'with the camera\'s own basis');
  const toward = cameraNormal(cam, view);
  assert.ok(Math.abs(toward.x) < 1e-9 && Math.abs(toward.y) < 1e-9 && Math.abs(toward.z - 1) < 1e-9, 'a face turned to the camera is (0, 0, 1)');
}

// The passes, drawn in Chromium through the export.
const NAME = `zz-volume-passes-${process.pid}`;
const DIR = join('tests', 'fixtures', NAME);
type Image = ReturnType<typeof decodePng>;
const rgbaOf = (image: Image): Uint8Array => {
  const out = new Uint8Array(image.width * image.height * 4);
  for (let i = 0; i < image.width * image.height; i++) {
    for (let c = 0; c < 3; c++) out[i * 4 + c] = image.pixels[i * image.channels + c];
    out[i * 4 + 3] = image.channels === 4 ? image.pixels[i * 4 + 3] : 255;
  }
  return out;
};
const pixel = (image: Image, x: number, y: number): number[] => [...image.pixels.subarray((y * image.width + x) * image.channels, (y * image.width + x) * image.channels + image.channels)];

const SHEETS = `import { defineAsset } from '@diorama/core';
import { Blob, Camera, Decal, Frame3, Round, Solid, Stage, Tube, vec3 } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
import { PALETTES } from '../../src/theme';

export const camera = () => new Camera({ tilt: 48, heightBoost: 1.2, contour: false }).at({ x: 48, y: 72 });
const ramp = (a: string, b: string, c: string) => ({ dark: PALETTES[a], base: PALETTES[b], lit: PALETTES[c] });
const stone = ramp('stoneDark', 'stone', 'stoneLit');
const form = { core: { ratio: 0.3, min: 4, max: 6 }, highlight: { ratio: 0.2, min: 3, max: 5 } };

export type Pass = 'color' | 'normal' | 'id' | undefined;
const options = (pass: Pass) => (pass ? { pass } : undefined);

export const sphere = (pass: Pass) => defineAsset({
  width: 96, height: 96, scale: 1, pivot: { x: 48, y: 72 }, data: { role: 'prop' },
  render({ ctx }) {
    const stage = new Stage(camera());
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 30), Math.PI / 2), 28, 28, 28), { ramp: stone, form });
    stage.draw(ctx, options(pass));
  },
});

export const sphere2 = (pass: Pass) => defineAsset({
  width: 96, height: 96, scale: 2, pivot: { x: 48, y: 72 }, data: { role: 'prop' },
  render({ ctx }) {
    const stage = new Stage(camera());
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 30), Math.PI / 2), 28, 28, 28), { ramp: stone, form });
    stage.draw(ctx, options(pass));
  },
});

export const cube = (pass: Pass) => defineAsset({
  width: 96, height: 96, scale: 1, pivot: { x: 48, y: 72 }, data: { role: 'prop' },
  render({ ctx }) {
    const stage = new Stage(camera());
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 0), Math.PI / 4), 30, 30, 30), { ramp: stone });
    stage.draw(ctx, options(pass));
  },
});

export const pair = (pass: Pass) => defineAsset({
  width: 96, height: 96, scale: 1, pivot: { x: 48, y: 72 }, data: { role: 'prop' },
  render({ ctx }) {
    const stage = new Stage(camera());
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(-18, 0, 16), Math.PI / 2), 14, 14, 14), { ramp: stone, form });
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(18, 0, 16), Math.PI / 2), 14, 14, 14), { ramp: stone, form });
    stage.draw(ctx, options(pass));
  },
});

export const kit = (pass: Pass) => defineAsset({
  width: 128, height: 128, scale: 1, pivot: { x: 64, y: 100 }, data: { role: 'prop' },
  render({ ctx }) {
    const cam = new Camera({ tilt: 48, heightBoost: 1.2, contour: false }).at({ x: 64, y: 100 });
    const stage = new Stage(cam);
    const crate = Solid.box(Frame3.facing(vec3(-36, 0, 0), Math.PI / 2), 22, 22, 22);
    stage.add(crate, { ramp: stone });
    stage.add(Decal.onFace(Frame3.facing(vec3(-36, 0, 0), Math.PI / 2), 'front', vec3(11, 0, 11), Polygon.ellipse(5, 5)), { fill: PALETTES.stoneLit }, { on: crate });
    stage.add(Round.cylinder(Frame3.facing(vec3(0, -10, 0), Math.PI / 2), 12, 30), { ramp: stone, form });
    stage.add(new Tube([vec3(30, -8, 4), vec3(36, -8, 22), vec3(48, -8, 30), vec3(52, -8, 44)], { start: 9, end: 4 }), { ramp: stone, form });
    stage.add(new Blob([Round.ellipsoid(Frame3.facing(vec3(4, 20, 14), Math.PI / 2), 16, 12, 12), Round.ellipsoid(Frame3.facing(vec3(20, 20, 18), Math.PI / 2), 10, 10, 10)]), { ramp: stone, form });
    stage.custom(vec3(-8, 30, 24), (c, k) => { const p = k.project(vec3(-8, 30, 24)); c.fillStyle = PALETTES.stoneLit; c.beginPath(); c.arc(p.x, p.y, 7, 0, Math.PI * 2); c.fill(); });
    stage.draw(ctx, options(pass));
  },
});
`;
const sheetFile = (maker: string, pass: string) => `import { ${maker} } from '../../src/shared';\nexport default ${maker}(${pass});\n`;

try {
  cpSync('tests/fixtures/volume-bad', DIR, { recursive: true, filter: (from) => !/(^|\/)(assets|\.diorama|review)(\/|$)/.test(from) });
  rmSync(join(DIR, 'sheets', 'props'), { recursive: true, force: true });
  mkdirSync(join(DIR, 'sheets', 'props'), { recursive: true });
  const lockFile = join(DIR, 'style.lock.json');
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  lock.palette.tokens.stoneMid = '#5c5953';
  writeFileSync(lockFile, JSON.stringify(lock, null, 2));
  writeFileSync(join(DIR, 'src', 'shared.ts'), SHEETS.replace("'../../src/theme'", "'./theme'"));
  for (const [maker, passes] of [['sphere', ['undefined', "'color'", "'normal'"]], ['sphere2', ['undefined', "'normal'"]], ['cube', ['undefined', "'normal'"]], ['pair', ["'id'"]], ['kit', ["undefined", "'normal'", "'id'"]]] as const) {
    for (const pass of passes) writeFileSync(join(DIR, 'sheets', 'props', `${maker}-${pass === 'undefined' ? 'none' : pass.replace(/'/g, '')}.ts`), sheetFile(maker, pass));
  }

  const exported = run(`npm run --silent export -- ${DIR} --no-cache`);
  assert.equal(exported.code, 0, `the sheets export:\n${exported.stdout}${exported.stderr}`);
  // A sheet that draws the normal pass as its picture exports what the pass left: what nothing answered is `UNANSWERED_NORMAL` (the neutral normal off by one in z); read it as the neutral one.
  const read = (name: string): Image => {
    const image = decodePng(readFileSync(join(DIR, 'assets', 'props', `${name}.png`)));
    if (name.endsWith('-normal')) for (let i = 0; i < image.width * image.height; i++) {
      const at = i * image.channels;
      if (image.pixels[at] === UNANSWERED_NORMAL[0] && image.pixels[at + 1] === UNANSWERED_NORMAL[1] && image.pixels[at + 2] === UNANSWERED_NORMAL[2]) image.pixels[at + 2] = 255;
    }
    return image;
  };
  const bytes = (name: string) => readFileSync(join(DIR, 'assets', 'props', `${name}.png`));

  // Test 5: asking for the color pass is drawing as before.
  assert.ok(bytes('sphere-none').equals(bytes('sphere-color')), 'the color pass is byte-identical with and without the pass argument');

  // Test 1: a sphere's normals.
  {
    const color = read('sphere-none');
    const normal = read('sphere-normal');
    const mask = alphaPlaneOf(rgbaOf(color), 4);
    const finished = finishNormalMap(rgbaOf(normal), mask);
    assert.deepEqual(normalMapIssues(finished, mask, color.width, color.height, 'y-up'), [], 'the finished normal map of a sphere is valid');
    const decoded = (x: number, y: number) => decodeNormal(...(pixel(normal, x, y).slice(0, 3) as [number, number, number]));
    const [cx, cy, cz] = decoded(48, 48);
    assert.ok(Math.abs(cx) < 0.1 && Math.abs(cy) < 0.2 && cz > 0.95, `the center of the sphere faces the viewer (${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)})`);
    // The edges: two pixels inside the outermost drawn pixel of the middle row and the middle column.
    const drawnAt = (x: number, y: number) => { const px = pixel(normal, x, y); return !(px[0] === 128 && px[1] === 128 && px[2] === 255); };
    const edge = (from: number, step: number, at: (i: number) => [number, number]) => { let i = from; while (!drawnAt(...at(i))) i += step; return i + 2 * step; };
    const right = decoded(edge(95, -1, (i) => [i, 48]), 48);
    assert.ok(right[0] > 0.8, `the right edge turns to the right (x ${right[0].toFixed(2)})`);
    const left = decoded(edge(0, 1, (i) => [i, 48]), 48);
    assert.ok(left[0] < -0.8, `the left edge turns to the left (x ${left[0].toFixed(2)})`);
    const top = decoded(48, edge(0, 1, (i) => [48, i]));
    assert.ok(top[1] > 0.8, `y-up: the top edge turns up (y ${top[1].toFixed(2)})`);
    const bottom = decoded(48, edge(95, -1, (i) => [48, i]));
    assert.ok(bottom[1] < -0.8, `and the bottom edge turns down (y ${bottom[1].toFixed(2)})`);
    // Every pixel the sphere covers in the normal pass is a unit normal that faces the viewer, and nothing outside the sphere is drawn.
    let drawn = 0;
    for (let y = 0; y < normal.height; y++) for (let x = 0; x < normal.width; x++) {
      const px = pixel(normal, x, y);
      if (px[0] === 128 && px[1] === 128 && px[2] === 255) continue;
      drawn++;
      const [nx, ny, nz] = decodeNormal(px[0], px[1], px[2]);
      assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) <= 0.02 && nz > 0, `pixel ${x},${y} is a unit normal`);
    }
    assert.ok(drawn > 1500, `the sphere draws its pixels (${drawn})`);
  }

  // At scale 2 the canvas has twice the pixels and the pass follows the canvas's transform: the same sphere, twice as large, with a valid map.
  {
    const color = read('sphere2-none');
    const normal = read('sphere2-normal');
    assert.equal(color.width, 192);
    const mask = alphaPlaneOf(rgbaOf(color), 4);
    assert.deepEqual(normalMapIssues(finishNormalMap(rgbaOf(normal), mask), mask, color.width, color.height, 'y-up'), [], 'the finished normal map of a sphere at scale 2 is valid');
    const [cx, cy, cz] = decodeNormal(...(pixel(normal, 96, 96).slice(0, 3) as [number, number, number]));
    assert.ok(Math.abs(cx) < 0.1 && Math.abs(cy) < 0.2 && cz > 0.95, `the center of the sphere at scale 2 faces the viewer (${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)})`);
    const drawn = [...Array(normal.width * normal.height).keys()].filter((i) => normal.pixels[i * normal.channels] !== 128 || normal.pixels[i * normal.channels + 2] !== 255).length;
    assert.ok(drawn > 4 * 1500, `and it covers four times the pixels (${drawn})`);
  }

  // Test 2 and the single source of truth: a cube is flat per face, and each face's map is the normal its color was shaded from.
  {
    const color = read('cube-none');
    const normal = read('cube-normal');
    const mask = alphaPlaneOf(rgbaOf(color), 4);
    const finished = finishNormalMap(rgbaOf(normal), mask);
    assert.deepEqual(normalMapIssues(finished, mask, color.width, color.height, 'y-up'), [], 'the finished normal map of a cube is valid');
    const cam = new Camera({ tilt: 48, heightBoost: 1.2, contour: false }).at({ x: 48, y: 72 });
    const cube = Solid.box(Frame3.facing(vec3(0, 0, 0), Math.PI / 4), 30, 30, 30);
    const visible = cube.visibleFaces(cam);
    assert.equal(visible.length, 3, 'a cube turned 45 degrees shows three faces');
    const kinds = new Set<string>();
    for (let y = 0; y < normal.height; y++) for (let x = 0; x < normal.width; x++) {
      const px = pixel(normal, x, y);
      if (px[0] === 128 && px[1] === 128 && px[2] === 255 && mask[y * normal.width + x] === 0) continue;
      kinds.add(px.slice(0, 3).join(','));
    }
    // The faces are flat, so each is one color; the pixels of the picture's soft edge that the pass did not draw are the neutral normal, which no face has.
    assert.ok([...kinds].filter((k) => k !== '128,128,255').length === 3, `one normal per visible face (found ${[...kinds].join(' | ')})`);
    const view = cam.viewDir;
    const upAxis = vec3(0, -view.z, view.y);
    const steps = [lock.palette.tokens.stoneDark, lock.palette.tokens.stone, lock.palette.tokens.stoneLit].map((hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
    for (const face of visible) {
      const c = face.points.reduce((s, p) => vec3(s.x + p.x / face.points.length, s.y + p.y / face.points.length, s.z + p.z / face.points.length), vec3(0, 0, 0));
      const at = cam.project(c);
      const px = pixel(normal, Math.round(at.x), Math.round(at.y));
      const [nx, ny, nz] = decodeNormal(px[0], px[1], px[2]);
      const world = vec3(nx, ny * upAxis.y + nz * view.y, ny * upAxis.z + nz * view.z);
      assert.ok(Math.hypot(world.x - face.normal.x, world.y - face.normal.y, world.z - face.normal.z) < 0.03, `the map of the face at ${Math.round(at.x)},${Math.round(at.y)} decodes to the face's own normal`);
      const step = rampStepFor(world, { dir: cam.lightDir, ambient: cam.light.ambient }, 3);
      const tone = pixel(color, Math.round(at.x), Math.round(at.y)).slice(0, 3);
      assert.deepEqual(tone, steps[step], `the face's tone is the step the decoded normal gives against the camera's light (step ${step})`);
    }
    assert.ok(new Set(visible.map((f) => rampStepFor(f.normal, { dir: cam.lightDir, ambient: cam.light.ambient }, 3))).size >= 2, 'the faces take different steps, so the check above separates them');
  }

  // Test 3: the id pass of two parts is two flat colors.
  {
    const id = read('pair-id');
    const colors = new Map<string, number>();
    for (let i = 0; i < id.width * id.height; i++) {
      const a = id.channels === 4 ? id.pixels[i * 4 + 3] : 255;
      assert.ok(a === 0 || a === 255, 'no pixel of the id map is half covered');
      if (a === 0) continue;
      const key = [...id.pixels.subarray(i * 4, i * 4 + 3)].join(',');
      colors.set(key, (colors.get(key) ?? 0) + 1);
    }
    assert.deepEqual([...colors.keys()].sort(), [idColorOf(0).join(','), idColorOf(1).join(',')].sort(), 'the id map of two parts has exactly their two colors');
    assert.ok([...colors.values()].every((n) => n > 400), 'and each fills a good part of the picture');
  }

  // Every kind of piece: the finished map is valid, and the id map holds one color per part.
  {
    const color = read('kit-none');
    const normal = read('kit-normal');
    const mask = alphaPlaneOf(rgbaOf(color), 4);
    const finished = finishNormalMap(rgbaOf(normal), mask);
    assert.deepEqual(normalMapIssues(finished, mask, color.width, color.height, 'y-up'), [], 'the finished normal map of solids, a decal, a cylinder, a tube, a blob and a custom piece is valid');
    const flat = [...Array(normal.width * normal.height).keys()].filter((i) => normal.pixels[i * 4] !== 128 || normal.pixels[i * 4 + 1] !== 128 || normal.pixels[i * 4 + 2] !== 255).length;
    assert.ok(flat > 3000, `the pieces draw their normals (${flat} pixels)`);
    const id = read('kit-id');
    const parts = new Set<number>();
    for (let i = 0; i < id.width * id.height; i++) {
      if (id.pixels[i * 4 + 3] === 0) continue;
      assert.equal(id.pixels[i * 4 + 3], 255, 'no pixel of the id map is half covered');
      const part = partOfIdColor(id.pixels[i * 4], id.pixels[i * 4 + 1], id.pixels[i * 4 + 2]);
      assert.ok(part >= 0 && part <= 5, `every pixel of the id map is one of the six parts (part ${part})`);
      parts.add(part);
    }
    assert.deepEqual([...parts].sort(), [0, 1, 2, 3, 4, 5], 'all six parts show in the id map: the crate, its decal, the cylinder, the tube, the blob and the custom piece');
  }
} finally {
  if (process.env.KEEP_PASSES_DIR) console.log(`kept ${DIR}`);
  else rmSync(DIR, { recursive: true, force: true });
}

// The pole of a round form: the tip of an ellipsoid is a ring of one point, and its normal is the surface's own there (straight up the form for the top, straight
// down for the bottom), the same for every point of the ring. A zero or an uneven normal there is interpolated into every triangle round the pole and shows
// as a pinch.
{
  const cam = new Camera({ tilt: 48, heightBoost: 1.2, contour: false }).at({ x: 48, y: 72 });
  const ball = Round.ellipsoid(Frame3.facing(vec3(0, 0, 10), 0), 10, 10, 10);
  const vertices = ball.mesh(cam).flat();
  assert.equal(vertices.filter((v) => Math.abs(Math.hypot(v.n.x, v.n.y, v.n.z) - 1) > 1e-6).length, 0, 'every vertex of a mesh has a unit normal, the poles too');
  for (const [height, up] of [[20, 1], [0, -1]] as const) {
    const top = cam.project(vec3(0, 0, height));
    const tip = vertices.filter((v) => Math.hypot(v.p.x - top.x, v.p.y - top.y) < 0.05);
    assert.ok(tip.length > 0, `the mesh has the pole at ${height}`);
    const want = cameraNormal(cam, vec3(0, 0, up));
    for (const v of tip) assert.ok(Math.hypot(v.n.x - want.x, v.n.y - want.y, v.n.z - want.z) < 1e-6, `the pole at ${height} has the normal of the surface there (${v.n.x.toFixed(2)}, ${v.n.y.toFixed(2)}, ${v.n.z.toFixed(2)})`);
  }
}

console.log('✨ volume passes tests passed.\n');
