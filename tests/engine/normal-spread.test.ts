/**
 * The ink line around a part has the normal of the surface beside it (VOL-02): the pass draws no contour, so the pixels the picture draws as ink and as the edge between ink and
 * fill are left unanswered, and `finishNormalMap` gives each the normal of the nearest answered pixel within a few pixels, whole and never blended. Without it the line reads
 * flat and facing the viewer, a dashed line of light along the side that turns away from a light. The pass is rasterized in node through the real `MapTarget` on a canvas of
 * bytes (as tests/engine/volume-bends.test.ts does), the picture's mask is the pass dilated by the contour's width, so no browser runs. Run alone with
 * `npx tsx tests/engine/normal-spread.test.ts`.
 */

import assert from 'node:assert/strict';
import { decodeNormal, normalMapIssues } from '@diorama/core/measure';
import { Camera, Frame3, MapTarget, NEUTRAL_NORMAL, Round, UNANSWERED_NORMAL, encodeNormal, finishNormalMap, vec3 } from '@diorama/volume';

console.log('🧪 Checking the normals of the ink line around a part ...\n');

const SIZE = 100;
const SCALE = 2;
const W = SIZE * SCALE;
const REACH = 5;
const cam = new Camera({ tilt: 48, heightBoost: 1.2, contour: false }).at({ x: SIZE / 2, y: SIZE / 2 });
const facing = Frame3.facing(vec3(0, 0, 22), Math.PI / 2);
const NEUTRAL = [128, 128, 255];

/** A canvas of bytes the pass reads and writes. Each `pass` is one MapTarget, so a second one reads what the first left, as two stages of a scene do. */
function canvas() {
  const data = new Uint8ClampedArray(W * W * 4);
  const ctx = {
    canvas: { width: W, height: W },
    getTransform: () => ({ a: SCALE, b: 0, c: 0, d: SCALE, e: 0, f: 0 }),
    getImageData: () => ({ data }),
    putImageData: () => {},
  } as unknown as CanvasRenderingContext2D;
  return { data, pass: (draw: (target: MapTarget) => void) => { const t = new MapTarget(ctx, 'normal'); draw(t); t.flush(); } };
}

const ball = (target: MapTarget) => Round.ellipsoid(facing, 20, 20, 20).drawMap(target, cam, { kind: 'normal', convention: 'y-up' });
const isUnanswered = (d: ArrayLike<number>, i: number) => d[i * 4] === UNANSWERED_NORMAL[0] && d[i * 4 + 1] === UNANSWERED_NORMAL[1] && d[i * 4 + 2] === UNANSWERED_NORMAL[2];
const key = (d: ArrayLike<number>, i: number) => `${d[i * 4]},${d[i * 4 + 1]},${d[i * 4 + 2]}`;

/** The picture's mask: the pass's answered pixels grown by `width` pixels (the ink line drawn round the part), alpha 255. */
function maskOf(d: ArrayLike<number>, width: number, alpha = 255): Uint8Array {
  const mask = new Uint8Array(W * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    if (isUnanswered(d, y * W + x)) continue;
    for (let dy = -width; dy <= width; dy++) for (let dx = -width; dx <= width; dx++) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx >= 0 && ny >= 0 && nx < W && ny < W && dx * dx + dy * dy <= width * width) mask[ny * W + nx] = alpha;
    }
  }
  return mask;
}

const LIGHT = [0.8, 0, 0.6];
const lit = (r: number, g: number, b: number) => {
  const n = decodeNormal(r, g, b);
  return n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
};

// What the pass leaves where nothing answered is not a normal any surface has, so the neutral normal a flat drawing writes on purpose is never taken for it.
{
  let steps = 0;
  for (let ix = -20; ix <= 20; ix++) for (let iy = -20; iy <= 20; iy++) for (let iz = 0; iz <= 20; iz++) {
    const len = Math.hypot(ix, iy, iz);
    if (len === 0) continue;
    for (const convention of ['y-up', 'y-down'] as const) {
      const [r, g, b] = encodeNormal(vec3(ix / len, iy / len, iz / len), convention);
      assert.ok(!(r === UNANSWERED_NORMAL[0] && g === UNANSWERED_NORMAL[1] && b === UNANSWERED_NORMAL[2]), `no surface encodes to the unanswered bytes (${ix},${iy},${iz})`);
      steps++;
    }
  }
  assert.deepEqual([...NEUTRAL_NORMAL], NEUTRAL, 'the neutral normal is 128,128,255');
  console.log(`✔ no normal of ${steps} directions encodes to the bytes of a pixel nothing answered`);
}

// A ball lit from one side: on the far side the ink line has the surface's normal, so it is as dark as the surface beside it.
{
  const { data, pass } = canvas();
  pass(ball);
  const mask = maskOf(data, 3);
  const plain = finishNormalMap(data, mask);
  const spread = finishNormalMap(data, mask, { width: W, reach: REACH });
  let line = 0;
  let wrongBefore = 0;
  let wrongAfter = 0;
  let blended = 0;
  const answered = new Set<string>();
  for (let i = 0; i < W * W; i++) if (!isUnanswered(data, i) && mask[i] > 0) answered.add(key(data, i));
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!isUnanswered(data, i) || mask[i] === 0) continue;
    line++;
    // The surface beside it: the nearest answered pixel.
    let best = Infinity;
    let beside = -1;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= W || ny >= W || isUnanswered(data, ny * W + nx)) continue;
      const d = dx * dx + dy * dy;
      if (d < best) [best, beside] = [d, ny * W + nx];
    }
    const surface = lit(data[beside * 4], data[beside * 4 + 1], data[beside * 4 + 2]);
    if (lit(plain[i * 4], plain[i * 4 + 1], plain[i * 4 + 2]) > surface + 0.05) wrongBefore++;
    if (lit(spread[i * 4], spread[i * 4 + 1], spread[i * 4 + 2]) > surface + 1e-6) wrongAfter++;
    if (!answered.has(key(spread, i))) blended++;
  }
  assert.ok(line > 400, `the ball has an ink line round it (${line} pixels)`);
  assert.ok(wrongBefore > 40, `without the spread the line has pixels that face the light more than the surface beside them (${wrongBefore} of ${line})`);
  assert.equal(wrongAfter, 0, `with the spread no pixel of the line faces the light more than the surface beside it (${wrongAfter} of ${line})`);
  assert.equal(blended, 0, 'every pixel of the line is the whole normal of a surface pixel, never a mix of two');
  // The line's far side, where the surface turns away from the light, is dark: the lit value of the whole line follows the ball's.
  assert.deepEqual(normalMapIssues(spread, mask, W, W, 'y-up'), [], 'the spread map is valid: unit normals facing the viewer inside the mask, neutral outside');
  // The answered pixels are not changed, and nothing outside the mask is.
  for (let i = 0; i < W * W; i++) {
    if (mask[i] === 0) assert.equal(key(spread, i), NEUTRAL.join(), `outside the mask a pixel is the neutral normal (${i})`);
    else if (!isUnanswered(data, i)) assert.equal(key(spread, i), key(data, i), `an answered pixel keeps its normal (${i})`);
  }
  console.log(`✔ a ball lit from the right: ${wrongBefore} of ${line} pixels of the ink line face the light more than the surface beside them without the spread, ${wrongAfter} with it`);
}

// The same map twice is the same bytes, and a pixel as near two surfaces takes the first in reading order.
{
  const { data, pass } = canvas();
  pass(ball);
  const mask = maskOf(data, 3);
  assert.deepEqual(finishNormalMap(data, mask, { width: W, reach: REACH }), finishNormalMap(data, mask, { width: W, reach: REACH }), 'deterministic');
  const w = 5;
  const row = new Uint8Array(w * 3 * 4);
  const set = (x: number, y: number, rgb: readonly number[]) => row.set([...rgb, 255], (y * w + x) * 4);
  for (let i = 0; i < w * 3; i++) set(i % w, Math.floor(i / w), UNANSWERED_NORMAL);
  set(2, 0, [200, 128, 200]);
  set(2, 2, [60, 128, 200]);
  const out = finishNormalMap(row, new Uint8Array(w * 3).fill(255), { width: w, reach: 2 });
  assert.deepEqual([...out.subarray((1 * w + 2) * 4, (1 * w + 2) * 4 + 3)], [200, 128, 200], 'the pixel between two surfaces, as near both, takes the one first in reading order');
  assert.deepEqual([...out.subarray((1 * w + 1) * 4, (1 * w + 1) * 4 + 3)], [200, 128, 200], 'and a pixel nearer the first takes the first');
  assert.deepEqual([...out.subarray((1 * w + 4) * 4, (1 * w + 4) * 4 + 3)], [128, 128, 255], 'a pixel farther than the reach from both is the neutral normal');
  console.log('✔ deterministic: the same bytes twice, and a tie goes to the first pixel in reading order');
}

// Where nothing answered and no surface is near, or the picture draws too little, or it is outside the picture, the map is neutral.
{
  const { data, pass } = canvas();
  pass(ball);
  const near = maskOf(data, 3);
  // A part of the picture far from the ball: a drawing of its own (an ink mark, a spark) that the pass knows nothing of.
  const far = near.slice();
  for (let y = 150; y < 190; y++) for (let x = 150; x < 190; x++) far[y * W + x] = 255;
  const finished = finishNormalMap(data, far, { width: W, reach: REACH });
  for (let y = 150; y < 190; y++) for (let x = 150; x < 190; x++) assert.equal(key(finished, y * W + x), NEUTRAL.join(), 'a drawn pixel with no surface in reach is neutral');
  // A soft edge: the same line drawn at less than half is left neutral.
  const faint = maskOf(data, 3, 100);
  const softly = finishNormalMap(data, faint, { width: W, reach: REACH });
  for (let i = 0; i < W * W; i++) if (isUnanswered(data, i)) assert.equal(key(softly, i), NEUTRAL.join(), 'a pixel the picture draws at under half takes no normal');
  // Without the argument nothing is spread (a caller that does not say what its width is).
  const none = finishNormalMap(data, near);
  for (let i = 0; i < W * W; i++) if (isUnanswered(data, i)) assert.equal(key(none, i), NEUTRAL.join(), 'without a spread every unanswered pixel is neutral');
  // The reach is a limit: a larger line is not covered farther out than that.
  const wide = maskOf(data, 9);
  const reached = finishNormalMap(data, wide, { width: W, reach: 2 });
  let beyond = 0;
  for (let i = 0; i < W * W; i++) {
    if (!isUnanswered(data, i) || wide[i] === 0) continue;
    if (key(reached, i) === NEUTRAL.join()) beyond++;
  }
  assert.ok(beyond > 100, `a line wider than the reach is covered only that far (${beyond} pixels are neutral past it)`);
  console.log('✔ neutral where no surface is within the reach, where the picture is faint, outside the mask, and without a spread');
}

// A flat drawing that answered neutral on purpose (a floor) is not covered by the surface that stands on it, and a surface does not spread onto it.
{
  const { data, pass } = canvas();
  // The floor first, as the first stage of a scene: one opaque flat ellipse that says neutral.
  const floor: [number, number][] = [];
  for (let k = 0; k < 64; k++) floor.push([SIZE / 2 + 44 * Math.cos((k / 64) * Math.PI * 2), SIZE / 2 + 22 * Math.sin((k / 64) * Math.PI * 2) + 14]);
  pass((target) => target.fillPolygon(floor.map(([x, y]) => ({ x, y })), NEUTRAL_NORMAL));
  const floorOnly = Uint8ClampedArray.from(data);
  pass(ball);
  const covered = new Uint8Array(W * W);
  for (let i = 0; i < W * W; i++) covered[i] = isUnanswered(data, i) ? 0 : 255;
  // The picture's mask: the floor and the ball with its line (the line is drawn over the floor too).
  const mask = maskOf(data, 3);
  const finished = finishNormalMap(data, mask, { width: W, reach: REACH });
  let floorPixels = 0;
  for (let i = 0; i < W * W; i++) {
    // Only the pixels the floor answered and the ball left alone are judged: where the ball wrote, the pixel is the ball's own.
    if (isUnanswered(floorOnly, i) || key(data, i) !== key(floorOnly, i)) continue;
    floorPixels++;
    assert.equal(key(finished, i), NEUTRAL.join(), `a floor pixel the ball did not draw is still neutral (${i % W},${Math.floor(i / W)})`);
  }
  assert.ok(floorPixels > 5000, `the floor round the ball is in the map (${floorPixels} pixels)`);
  // The ink line over the floor stays the floor's neutral normal: the floor answered there, the surface does not spread onto what something answered.
  console.log(`✔ a floor that answered neutral stays neutral round the ball (${floorPixels} pixels, ${covered.reduce((s, v) => s + (v ? 1 : 0), 0)} answered in all)`);
}

console.log('\n✨ ink line normal tests passed.\n');
