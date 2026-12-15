/**
 * Lighting in Phaser with the maps of atlas contract 3 (EXP-01, D-28, D-30, D-41, D-42): headless Chromium, WebGL in software, the lit fixture (tests/fixtures/lit)
 * exported through the real command and served to the page tests/phaser/page/lit.ts.
 *
 * - The sphere test: a ball lit by one light at eight angles. The light's direction on the screen is the direction the lit side of the ball is on, so the normal map is read
 *   in the convention the exporter writes (y-up, D-45). A mirrored convention would pass 0 and 180 degrees and swap 90 and 270.
 * - A sheet cut in bands is lit the same as one texture (the normal map is cut with the picture).
 * - The emissive overlay follows the sprite's frame and shows the glow's own pixels whatever the light does; it goes with the sprite.
 * - A texture's filter is its atlas's (smooth when it says nothing, D-42), whatever `pixelArt` says.
 * - A sprite with no normal map is lit by the scene's ambient color alone (D-41).
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { serve, type Served } from './serve';
// The page's `window.lit`, for the types of what the test reads.
import type {} from './page/lit';

console.log('🧪 Checking the lit sprites in Chromium (WebGL, the lit fixture): the sphere under eight lights, bands, the glow, the filter and the flat light...\n');

const LIT = 'tests/fixtures/lit';
/** The angles the light is held at, degrees: 0 is right and 90 is up on the screen. */
const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];
/** Where the ball is on the canvas and how large it is drawn (demo/lit.ts's LIT). */
const BALL = { x: 470, y: 380, radius: 24 * 2 * 3 };

const exported = spawnSync('npm', ['run', '--silent', 'export', '--', LIT, '--no-cache'], { encoding: 'utf8' });
assert.equal(exported.status, 0, `the lit fixture exports:\n${exported.stdout}${exported.stderr}`);

// The sheets as the page loads them: the lit fixture's exports, and two copies of the sphere that say their filter.
const work = mkdtempSync(join(tmpdir(), 'diorama-lit-'));
const assets = join(work, 'assets');
cpSync(join(LIT, 'assets'), assets, { recursive: true });
for (const filter of ['nearest', 'linear']) {
  const atlas = JSON.parse(readFileSync(join(assets, 'props/sphere.json'), 'utf8')) as { meta: { image: string; filter?: string; maps: { normal: { image: string } } } };
  atlas.meta.filter = filter;
  atlas.meta.image = `sphere-${filter}.png`;
  atlas.meta.maps.normal.image = `sphere-${filter}.normal.png`;
  writeFileSync(join(assets, `props/sphere-${filter}.json`), JSON.stringify(atlas));
  cpSync(join(assets, 'props/sphere.png'), join(assets, `props/sphere-${filter}.png`));
  cpSync(join(assets, 'props/sphere.normal.png'), join(assets, `props/sphere-${filter}.normal.png`));
}

function luminance(r: number, g: number, b: number) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

let served: Served | undefined;
try {
  served = await serve({ '/lit-page': { module: '/tests/phaser/page/lit.ts' } }, { folders: { '/assets-lit': assets } });
  await sphere(served);
  await bands(served);
  await glow(served);
  await filters(served);
  await flat(served);
  console.log('✔ Lit: the ball is shaded from the side its light is on, a banded sheet is lit as a whole one, the glow follows its frame and stays unlit, the filter is the atlas\'s and a flat piece sits in the ambient light.\n');
} finally {
  await served?.close();
  rmSync(work, { recursive: true, force: true });
}

/** A page of the lit page module, ready: `scene` picks what it draws. */
async function open({ base, browser }: Served, scene: string, query = ''): Promise<{ page: Page; problems: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.stack ?? error.message}`));
  page.on('console', (message) => {
    if ((message.type() === 'error' || message.type() === 'warning') && !/GPU stall|GL Driver Message|SwiftShader|willReadFrequently/i.test(message.text())) problems.push(`${message.type()}: ${message.text()}`);
  });
  await page.goto(`${base}/lit-page?scene=${scene}${query}`);
  await page.waitForFunction(() => window.lit?.ready === true, null, { timeout: 60_000, polling: 100 }).catch((error: Error) => {
    throw new Error(`${scene}: the page did not get ready: ${error.message}\n${problems.join('\n')}`);
  });
  return { page, problems };
}

function step(page: Page, frames = 2) {
  return page.evaluate((n) => window.lit!.step(n), frames);
}
function pixels(page: Page, x: number, y: number, w: number, h: number) {
  return page.evaluate(([x, y, w, h]) => window.lit!.pixels(x, y, w, h), [x, y, w, h]);
}

/** The ball in the bench's lit scene, the lamp out of the picture, under one light held at an angle (intensity 0: no light at all). */
async function ball(served: Served, intensity: number | null, angle: number) {
  const { page, problems } = await open(served, 'ball');
  await page.evaluate(([intensity, angle]) => {
    window.lit!.ball!.isolate();
    window.lit!.ball!.setAngle(angle!);
    if (intensity !== null) window.lit!.ball!.setIntensity(intensity);
  }, [intensity, angle] as const);
  await step(page);
  const box = BALL.radius + 8;
  const data = await pixels(page, BALL.x - box, BALL.y - box, box * 2, box * 2);
  await page.close();
  assert.deepEqual(problems, [], 'the page logged nothing');
  return { data, size: box * 2 };
}

/** What the ball's pixels say about the light: the luminance-weighted centroid direction, and the mean luminance of the lit half minus the far half's. */
function readBall(data: number[], size: number, angle: number, base?: number[]) {
  const toward = [Math.cos((angle * Math.PI) / 180), -Math.sin((angle * Math.PI) / 180)];
  let [sx, sy, total, near, nearN, far, farN] = [0, 0, 0, 0, 0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      if (data[at + 3] < 255) continue;
      const lum = luminance(data[at], data[at + 1], data[at + 2]) - (base ? luminance(base[at], base[at + 1], base[at + 2]) : 0);
      const [dx, dy] = [x + 0.5 - size / 2, y + 0.5 - size / 2];
      sx += lum * dx;
      sy += lum * dy;
      total += lum;
      if (dx * toward[0] + dy * toward[1] > 0) (near += lum), nearN++;
      else (far += lum), farN++;
    }
  }
  const centroid = (Math.atan2(-sy, sx) * 180) / Math.PI;
  const off = Math.abs(((centroid - angle + 540) % 360) - 180);
  return { centroid, off, near: near / nearN, far: far / farN, spread: near / nearN - far / farN, pixels: nearN + farN };
}

async function sphere(served: Served) {
  console.log('  the sphere under a light at eight angles (y-up, D-45)');
  const dark = await ball(served, 0, 0);
  const rows: string[] = [];
  const failures: string[] = [];
  for (const angle of ANGLES) {
    const lit = await ball(served, null, angle);
    // The picture has the style lock's own light baked in (D-14), so the ball is read as the light adds to it: its pixels minus the same sprite with no light.
    const raw = readBall(lit.data, lit.size, angle);
    const added = readBall(lit.data, lit.size, angle, dark.data);
    rows.push(`    ${String(angle).padStart(3)} deg: centroid ${added.centroid.toFixed(1).padStart(6)} (off ${added.off.toFixed(1).padStart(4)}), lit half ${added.near.toFixed(1)} vs far half ${added.far.toFixed(1)} (+${added.spread.toFixed(1)})  | raw: centroid ${raw.centroid.toFixed(1)} off ${raw.off.toFixed(1)}, lit half +${raw.spread.toFixed(1)}`);
    if (added.off > 45) failures.push(`${angle}: the added light's centroid is ${added.centroid.toFixed(1)} degrees, ${added.off.toFixed(1)} off`);
    if (added.spread < 20) failures.push(`${angle}: the half facing the light is only ${added.spread.toFixed(1)} brighter than the far half`);
  }
  console.log(rows.join('\n'));
  assert.deepEqual(failures, [], `the ball is shaded from the light's side:\n${failures.join('\n')}`);
}

async function bands(served: Served) {
  console.log('  a sheet cut in bands is lit as a whole one');
  const whole = await open(served, 'turntable');
  const wholeInfo = await whole.page.evaluate(() => window.lit!.turntable!());
  await step(whole.page);
  const a = await pixels(whole.page, 0, 0, 768, 384);
  const banded = await open(served, 'turntable', '&max=400');
  const bandedInfo = await banded.page.evaluate(() => window.lit!.turntable!());
  await step(banded.page);
  const b = await pixels(banded.page, 0, 0, 768, 384);
  assert.deepEqual([wholeInfo.sources, wholeInfo.dataSources], [1, 1], 'a sheet that fits is one picture with one normal map');
  assert.deepEqual([bandedInfo.sources, bandedInfo.dataSources], [2, 2], 'a sheet larger than the limit is cut in two bands, and its normal map in the same two');
  assert.deepEqual(wholeInfo.frames.sort(), ['S_0', 'S_1', 'W_0', 'W_1', 'N_0', 'N_1', 'E_0', 'E_1'].sort(), 'every cell is a frame');
  let worst = 0;
  let drawn = 0;
  for (let i = 0; i < a.length; i++) {
    worst = Math.max(worst, Math.abs(a[i] - b[i]));
    if (i % 4 === 3 && a[i] > 0) drawn++;
  }
  assert.ok(drawn > 5000, `the cells draw something (${drawn} pixels)`);
  assert.ok(worst <= 2, `banded and whole lighting differ by at most 2 levels, not ${worst}`);
  console.log(`    ${drawn} pixels drawn, the largest difference between banded and whole: ${worst} level(s)`);
  await whole.page.close();
  await banded.page.close();
  assert.deepEqual([...whole.problems, ...banded.problems], [], 'the pages logged nothing');
}

async function glow(served: Served) {
  console.log('  the emissive overlay');
  const { page, problems } = await open(served, 'synth');
  const info = await page.evaluate(() => ({ blocks: window.lit!.synth!.blocks, colors: window.lit!.synth!.colors, lighting: window.lit!.synth!.overlayLighting(), additive: window.lit!.synth!.overlayAdditive() }));
  assert.equal(info.lighting, false, 'the overlay is never lit');
  assert.ok(info.additive, 'and adds to what is under it');
  const at = async (point: { x: number; y: number }) => (await pixels(page, point.x + 4, point.y + 4, 1, 1)).slice(0, 3);
  const near = (got: number[], want: readonly number[], why: string) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 3), `${why}: ${got} is not ${want}`);
  await step(page);
  near(await at(info.blocks.glow.a), info.colors.emissive, 'frame a glows with the emissive map\'s color');
  assert.deepEqual(await at(info.blocks.glow.b), [0, 0, 0], 'where frame b glows, frame a does not');
  // The light moves: the glow does not.
  const before = await pixels(page, 136, 100, 24, 28);
  await page.evaluate(() => window.lit!.synth!.moveLight(40, 200));
  await step(page);
  assert.deepEqual(await pixels(page, 136, 100, 24, 28), before, 'the glow\'s pixels do not change when the light moves');
  // The sprite changes frame, and the overlay follows.
  await page.evaluate(() => window.lit!.synth!.setFrame('b'));
  await step(page);
  assert.equal(await page.evaluate(() => window.lit!.synth!.overlayFrame()), 'b', 'the overlay is on the sprite\'s frame');
  near(await at(info.blocks.glow.b), info.colors.emissive, 'frame b glows where its emissive map says');
  assert.deepEqual(await at(info.blocks.glow.a), [0, 0, 0], 'and the place frame a glowed is dark');
  // A character changes sheet with each clip, and its frames have the same names in every sheet: the overlay takes the new sheet's emissive map, in the new frame, and
  // is hidden when the new sheet has none.
  const two = await page.evaluate(() => window.lit!.synth!.glow2);
  await page.evaluate(() => window.lit!.synth!.setTexture('synth2', 'a'));
  await step(page);
  assert.deepEqual(await page.evaluate(() => window.lit!.synth!.overlay()), { key: 'synth2:emissive', frame: 'a', visible: true }, 'after a change of sheet the overlay is the new sheet\'s emissive map');
  near(await at(two.blocks.a), two.color, 'the new sheet glows with its own map');
  assert.deepEqual(await at(info.blocks.glow.a), [0, 0, 0], 'and the old sheet\'s glow is gone');
  await page.evaluate(() => window.lit!.synth!.setTexture('bare', 'b'));
  await step(page);
  assert.equal((await page.evaluate(() => window.lit!.synth!.overlay())).visible, false, 'a sheet with no emissive map hides the overlay');
  assert.deepEqual(await at(two.blocks.b), [0, 0, 0], 'and nothing glows');
  await page.evaluate(() => window.lit!.synth!.setTexture('synth', 'b'));
  await step(page);
  assert.deepEqual(await page.evaluate(() => window.lit!.synth!.overlay()), { key: 'synth:emissive', frame: 'b', visible: true }, 'back on a sheet with a map the overlay is shown again, on its frame');
  near(await at(info.blocks.glow.b), info.colors.emissive, 'and glows');
  // A sprite that starts on a sheet with no map and gets one later still glows.
  const late = await page.evaluate(() => window.lit!.synth!.late);
  assert.equal((await page.evaluate(() => window.lit!.synth!.late.overlay())).visible, false, 'a sprite on a sheet with no emissive map has a hidden overlay');
  await page.evaluate(() => window.lit!.synth!.late.setTexture('synth', 'a'));
  await step(page);
  near((await pixels(page, late.at.x + 40 + 4, late.at.y + 4 + 4, 1, 1)).slice(0, 3), info.colors.emissive, 'a sprite that gets a sheet with a map later glows');
  // It goes with the sprite.
  await page.evaluate(() => window.lit!.synth!.destroySprite());
  await step(page);
  assert.equal(await page.evaluate(() => window.lit!.synth!.overlayFrame()), null, 'the overlay is destroyed with its sprite');
  assert.deepEqual(await at(info.blocks.glow.b), [0, 0, 0], 'and its glow is gone');
  await page.close();
  assert.deepEqual(problems, [], 'the page logged nothing');
}

async function filters(served: Served) {
  console.log('  the filter is the atlas\'s (D-42)');
  const { page, problems } = await open(served, 'filters');
  const modes = await page.evaluate(() => ({ modes: window.lit!.filters!(), nearest: window.FilterMode!.NEAREST, linear: window.FilterMode!.LINEAR }));
  const { nearest, linear } = modes;
  assert.notEqual(nearest, linear);
  const expect = (key: string, mode: number) => {
    const { source, data } = modes.modes[key];
    assert.deepEqual([source, data], [[mode], [mode]], `${key}: the picture and its normal map share the filter (${mode === nearest ? 'nearest' : 'linear'})`);
  };
  expect('props/sphere', linear);
  expect('props/sphere-nearest', nearest);
  expect('props/sphere-linear', linear);
  await page.close();
  assert.deepEqual(problems, [], 'the page logged nothing');
}

async function flat(served: Served) {
  console.log('  a piece with no normal map is lit by the ambient color (D-41)');
  const { page, problems } = await open(served, 'synth');
  const info = await page.evaluate(() => ({ at: window.lit!.synth!.blocks.flat, colors: window.lit!.synth!.colors }));
  await step(page);
  const want = info.colors.flat.map((c, i) => (c * info.colors.ambient[i]) / 255);
  const read = async () => (await pixels(page, info.at.x + 4, info.at.y + 4, 1, 1)).slice(0, 3);
  const first = await read();
  assert.ok(first.every((v, i) => Math.abs(v - want[i]) <= 2), `the flat piece is its color times the ambient: ${first}, not ${want.map((v) => v.toFixed(1))}`);
  // A light on top of it moves nothing.
  await page.evaluate(([x, y]) => window.lit!.synth!.moveLight(x, y), [info.at.x + 16, info.at.y + 16] as const);
  await step(page);
  assert.deepEqual(await read(), first, 'a light at the piece does not change it');
  await page.close();
  assert.deepEqual(problems, [], 'the page logged nothing');
}
