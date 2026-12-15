/**
 * The light of a volume project comes from its style lock (VOL-01, D-12, D-26): the lock's direction is the camera's azimuth, the
 * lock's elevation and ambient are the camera's, and a form is shaded in 3 to 5 steps of its ramp, from that light, never as a gradient.
 * The pure parts run first; the last part exports a sphere lit from each of the 8 directions (through the same command a project uses)
 * and reads the pixels back. Run alone with `npx tsx tests/engine/volume-light.test.ts`.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_LIGHT_DIRECTION } from '@diorama/core/heuristics';
import { rampStepFor, stepOfAmount } from '@diorama/draw';
import { Camera, cameraLightOf, lightStepOf, rampSteps, rampTone, shadeRampOf, vec3 } from '@diorama/volume';
import { parseStyleLock } from '@diorama/schema';
import { decodePng } from '../../apps/cli/png.js';
import { run } from '../cli/helpers';

console.log('🧪 Checking that volume shading follows the style lock\'s light ...\n');

// The one table: the 8 names are sides of the screen (x to the right, y down), and the camera's azimuth is that side's angle.
const SIDES: Record<string, [number, number]> = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };
const DIRECTIONS = Object.keys(SIDES);
for (const name of DIRECTIONS) {
  const [dx, dy] = SIDES[name];
  assert.deepEqual(lightStepOf({ light: { direction: name } }), [dx, dy], `lightStepOf ${name}`);
  const { azimuth } = cameraLightOf({ light: { direction: name } });
  const angle = (((Math.atan2(dy, dx) * 180) / Math.PI) + 360) % 360;
  assert.ok(Math.abs(azimuth - angle) < 1e-6, `${name} is azimuth ${angle}, got ${azimuth}`);
  const onScreen = new Camera({ light: cameraLightOf({ light: { direction: name } }) }).lightOnScreen;
  const length = Math.hypot(dx, dy);
  assert.ok(Math.abs(onScreen.x - dx / length) < 1e-9 && Math.abs(onScreen.y - dy / length) < 1e-9, `${name}: the camera's highlight side is the lock's side`);
}
assert.ok(Math.abs(cameraLightOf({ light: { vector: [0, -3, 1] } }).azimuth - 270) < 1e-6, 'a vector gives its own angle');
assert.deepEqual(lightStepOf({ light: { vector: [-5, -1, 2] } }), [-1, 0], 'and the nearest of the eight as a step');
assert.equal(new Camera().light.azimuth, cameraLightOf(undefined).azimuth, 'a camera with no light has the light of a lock with none');
assert.equal(cameraLightOf(undefined).azimuth, 135, 'a lock with no light lights from the lower left, azimuth 135');
assert.equal(cameraLightOf({ light: { direction: 'sw' } }).azimuth, 135, 'the same as one that names sw');
assert.equal(cameraLightOf({ light: { direction: 'nw' } }).azimuth, 225, 'nw is still there for a project that wants a light from behind');
assert.deepEqual(lightStepOf(undefined), [-1, 1], 'and its step is toward the lower left');
for (const lockFile of ['templates/project/style.lock.json', 'tests/fixtures/primitives/style.lock.json']) {
  const read = parseStyleLock(readFileSync(lockFile, 'utf8'), lockFile);
  assert.ok(read.ok && 'direction' in read.value.light && read.value.light.direction === DEFAULT_LIGHT_DIRECTION, `${lockFile} lights from the default side`);
}

// Test 3: the defaults of the two new fields, and their ranges.
const lit = cameraLightOf({ light: { direction: 'e' } });
assert.equal(lit.elevation, 45, 'elevation defaults to 45');
assert.equal(lit.ambient, 0.35, 'ambient defaults to 0.35');
assert.deepEqual(cameraLightOf({ light: { direction: 'e', elevation: 70, ambient: 0.2 } }), { azimuth: 0, elevation: 70, ambient: 0.2 }, 'the lock\'s own values are used');
const lockWith = (light: unknown) => parseStyleLock(JSON.stringify({
  version: 2, direction: 'volume', palette: { tokens: { ink: '#15131a' }, ramps: { ink: ['ink'] } }, outline: { mode: 'none' },
  light, camera: { tilt: 48 }, scale: { character: 80 }, overrides: [],
}), 'style.lock.json');
assert.equal(lockWith({ direction: 'nw', elevation: 60, ambient: 0.5 }).ok, true, 'the schema accepts both fields');
assert.equal(lockWith({ vector: [-1, -1, 1], elevation: 0, ambient: 1 }).ok, true, 'on a vector too, at the ends of their ranges');
for (const bad of [{ elevation: 91 }, { elevation: -1 }, { ambient: 1.1 }, { ambient: -0.1 }, { ambient: 'dim' }]) {
  assert.equal(lockWith({ direction: 'nw', ...bad }).ok, false, `${JSON.stringify(bad)} is refused`);
}

// The steps: one index from a normal and a light, 3 to 5 of them, the same every time.
const up = vec3(0, 0, 1);
const light = { dir: vec3(0, 0, 1), ambient: 0.35 };
for (const steps of [3, 4, 5]) {
  assert.equal(rampStepFor(up, light, steps), steps - 1, `facing the light takes the lightest of ${steps} steps`);
  assert.equal(rampStepFor(vec3(0, 0, -1), light, steps), 0, `facing away takes the darkest of ${steps}`);
  const seen = new Set<number>();
  for (let i = 0; i <= 100; i++) seen.add(stepOfAmount(i / 100, steps));
  assert.deepEqual([...seen], Array.from({ length: steps }, (_, k) => k), `${steps} steps are all used, in order, and no other`);
}
assert.equal(rampStepFor(vec3(1, 0, 0), { dir: vec3(0, 0, 1), ambient: 0.35 }, 3), 0, 'a face edge-on to the light is in shadow');
assert.ok(rampStepFor(vec3(1, 0, 1), { dir: vec3(0, 0, 1), ambient: 0.9 }, 5) > rampStepFor(vec3(1, 0, 1), { dir: vec3(0, 0, 1), ambient: 0.1 }, 5), 'a higher ambient lifts a face towards the lit steps');
const ramp3 = { dark: '#111111', base: '#777777', lit: '#eeeeee' };
assert.deepEqual([0, 0.4, 0.9].map((t) => rampTone(ramp3, t)), ['#111111', '#777777', '#eeeeee'], 'a ramp of three tones still shades in three');
const seven = ['#101010', '#303030', '#505050', '#707070', '#909090', '#b0b0b0', '#d0d0d0'];
assert.equal(rampSteps(shadeRampOf(seven)).length, 5, 'a ramp of more than 5 colors shades with 5 of them');
assert.deepEqual(rampSteps(shadeRampOf(seven)), [0, 2, 3, 5, 6].map((k) => seven[k]), 'evenly chosen, the ends kept');
assert.equal(rampSteps(shadeRampOf(seven))[0], seven[0]);
assert.equal(rampSteps(shadeRampOf(seven))[4], seven[6]);
assert.equal(rampSteps(shadeRampOf(['#101010', '#202020', '#303030', '#404040'])).length, 4, 'a ramp of 4 shades with 4');
assert.equal(rampSteps(shadeRampOf(['#101010', '#eeeeee'])).length, 3, 'a ramp of 2 colors gets a base between them');

// A sphere lit from each of the 8 directions, exported and read back.
const NAME = `zz-volume-light-${process.pid}`;
const DIR = join('tests', 'fixtures', NAME);
type Rgb = [number, number, number];
const hex = (value: string): Rgb => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb;
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

try {
  cpSync('tests/fixtures/volume-bad', DIR, { recursive: true, filter: (from) => !/(^|\/)(assets|\.diorama|review)(\/|$)/.test(from) });
  rmSync(join(DIR, 'sheets', 'props'), { recursive: true, force: true });
  mkdirSync(join(DIR, 'sheets', 'props'), { recursive: true });
  const lockFile = join(DIR, 'style.lock.json');
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  lock.palette.tokens.stoneMid = '#5c5953';
  lock.palette.tokens.stoneMid2 = '#a09c94';
  writeFileSync(lockFile, JSON.stringify(lock, null, 2));
  const sheet = (light: string, ramp: string) => `import { defineAsset } from '@diorama/core';
import { Camera, Frame3, Round, Stage, cameraLightOf, shadeRampOf, vec3 } from '@diorama/volume';
import { PALETTES } from '../../src/theme';

export default defineAsset({
  width: 96,
  height: 96,
  scale: 1,
  pivot: { x: 48, y: 72 },
  data: { role: 'prop' },
  render({ ctx }) {
    const camera = new Camera({ tilt: 48, heightBoost: 1.2, light: cameraLightOf({ light: ${light} }), contour: false }).at({ x: 48, y: 72 });
    const stage = new Stage(camera);
    const ramp = shadeRampOf(${ramp});
    stage.object().add(Round.ellipsoid(Frame3.facing(vec3(0, 0, 30), Math.PI / 2), 28, 28, 28), { ramp, form: { core: { ratio: 0.3, min: 4, max: 6 }, highlight: { ratio: 0.2, min: 3, max: 5 } } });
    stage.draw(ctx);
  },
});
`;
  const FOUR = '[PALETTES.stoneDark, PALETTES.stoneMid, PALETTES.stone, PALETTES.stoneLit]';
  for (const name of DIRECTIONS) writeFileSync(join(DIR, 'sheets', 'props', `lit-${name}.ts`), sheet(`{ direction: '${name}' }`, FOUR));
  writeFileSync(join(DIR, 'sheets', 'props', 'long.ts'), sheet(`{ direction: 'nw' }`, '[PALETTES.ink, PALETTES.stoneDark, PALETTES.stoneMid, PALETTES.stone, PALETTES.stoneMid2, PALETTES.stoneLit, PALETTES.white]'));

  const exported = run(`npm run --silent export -- ${DIR} --no-cache`);
  assert.equal(exported.code, 0, `the spheres export:\n${exported.stdout}${exported.stderr}`);

  const tokens = lock.palette.tokens as Record<string, string>;
  const steps = ['stoneDark', 'stoneMid', 'stone', 'stoneLit'].map((t) => hex(tokens[t]));
  const read = (name: string) => decodePng(readFileSync(join(DIR, 'assets', 'props', `${name}.png`)));
  const pixels = (image: ReturnType<typeof decodePng>) => {
    const { width, height, pixels: data, channels } = image;
    const at = (x: number, y: number): { rgb: Rgb; a: number } => {
      const i = (y * width + x) * channels;
      return { rgb: [data[i], data[i + 1], data[i + 2]], a: channels === 4 ? data[i + 3] : 255 };
    };
    return { width, height, at };
  };
  const near = (a: Rgb, b: Rgb, tolerance = 6) => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance && Math.abs(a[2] - b[2]) <= tolerance;
  /** The pixels of the form at least 2 px inside its edge, which is where the antialiasing of the silhouette ends. */
  const interior = (image: ReturnType<typeof decodePng>) => {
    const { width, height, at } = pixels(image);
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && at(x, y).a === 255;
    const inside: { x: number; y: number; rgb: Rgb }[] = [];
    const all: { x: number; y: number }[] = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (at(x, y).a > 0) all.push({ x, y });
      let ok = true;
      for (let dy = -2; dy <= 2 && ok; dy++) for (let dx = -2; dx <= 2 && ok; dx++) if (!solid(x + dx, y + dy)) ok = false;
      if (ok) inside.push({ x, y, rgb: at(x, y).rgb });
    }
    const cx = all.reduce((s, p) => s + p.x, 0) / all.length;
    const cy = all.reduce((s, p) => s + p.y, 0) / all.length;
    return { inside, cx, cy };
  };

  for (const name of DIRECTIONS) {
    const { inside, cx, cy } = interior(read(`lit-${name}`));
    assert.ok(inside.length > 800, `the ${name} sphere has an interior`);
    // Test 1: the luminance centroid sits on the side the lock names.
    const total = inside.reduce((s, p) => s + luminance(p.rgb), 0);
    const ox = inside.reduce((s, p) => s + luminance(p.rgb) * (p.x - cx), 0) / total;
    const oy = inside.reduce((s, p) => s + luminance(p.rgb) * (p.y - cy), 0) / total;
    const [dx, dy] = SIDES[name];
    const cos = (ox * dx + oy * dy) / (Math.hypot(ox, oy) * Math.hypot(dx, dy));
    assert.ok(Math.hypot(ox, oy) > 0.3, `${name}: the bright side is off-center (${ox.toFixed(2)}, ${oy.toFixed(2)})`);
    assert.ok(cos >= Math.SQRT1_2 - 1e-9, `${name}: the lit side is within 45 degrees of the side the lock names (centroid offset ${ox.toFixed(2)}, ${oy.toFixed(2)}, cos ${cos.toFixed(2)})`);

    // Test 2: every pixel is a step or a short transition, and luminance does not follow the distance from the center.
    const image = pixels(read(`lit-${name}`));
    // A pixel that is none of the steps belongs to a transition; the run of such pixels across it, horizontally or vertically, is its width (the shorter of the two).
    const mixed = (x: number, y: number) => x >= 0 && y >= 0 && x < image.width && y < image.height && image.at(x, y).a === 255 && !steps.some((s) => near(image.at(x, y).rgb, s));
    const run = (x: number, y: number, dx: number, dy: number) => { let n = 0; while (mixed(x + n * dx, y + n * dy)) n++; return n; };
    let worst = 0;
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      if (!mixed(x, y)) continue;
      const across = Math.min(run(x, y, 1, 0) + run(x, y, -1, 0) - 1, run(x, y, 0, 1) + run(x, y, 0, -1) - 1);
      worst = Math.max(worst, across);
    }
    assert.ok(worst <= 2, `${name}: a transition between steps is at most 2 px wide (found ${worst})`);
    const dist = inside.map((p) => Math.hypot(p.x - cx, p.y - cy));
    const lum = inside.map((p) => luminance(p.rgb));
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    const md = mean(dist);
    const ml = mean(lum);
    const corr = dist.reduce((s, d, i) => s + (d - md) * (lum[i] - ml), 0) / Math.sqrt(dist.reduce((s, d) => s + (d - md) ** 2, 0) * lum.reduce((s, l) => s + (l - ml) ** 2, 0));
    assert.ok(Math.abs(corr) < 0.5, `${name}: luminance does not track the distance from the center (r = ${corr.toFixed(2)})`);
  }

  // A ramp of 7 colors shows 5 levels at most.
  const long = interior(read('long'));
  const counts = new Map<string, number>();
  for (const p of long.inside) counts.set(p.rgb.join(','), (counts.get(p.rgb.join(',')) ?? 0) + 1);
  const levels = [...counts.values()].filter((n) => n > long.inside.length * 0.005).length;
  assert.ok(levels <= 5 && levels >= 3, `a 7-color ramp shades with 3 to 5 levels, found ${levels}`);
} finally {
  if (process.env.KEEP_LIGHT_DIR) console.log(`kept ${DIR}`);
  else rmSync(DIR, { recursive: true, force: true });
}

console.log('✨ volume light tests passed.\n');
