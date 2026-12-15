/**
 * A bent tube has a normal that agrees with its surface, whichever way it is built (VOL-02): the same tube from either end, mirrored left and right, with a bend of
 * 90 degrees and one nearly folded back, in several planes. The normal pass is rasterized in node through the real `MapTarget` on a canvas of bytes (the pass reads
 * and writes ImageData and nothing else of the canvas), so no browser runs. A surface turned inside out reads as an edge-on rainbow: normals that point away from the
 * way out of the tube are lifted to the minimum z, so the share of such pixels, and a jump between neighbours, measure it. Run alone with
 * `npx tsx tests/engine/volume-bends.test.ts`.
 */

import assert from 'node:assert/strict';
import { decodeNormal } from '@diorama/core/measure';
import { Camera, MapTarget, Round, Tube, add3, cross3, norm3, scale3, sub3, vec3, type Vec3 } from '@diorama/volume';

console.log('🧪 Checking the normals of bent tubes (both directions, mirrored, bends of 90 and 170 degrees) ...\n');

const SIZE = 140;
const SCALE = 2;
const cam = new Camera({ tilt: 48, heightBoost: 1.2, contour: false }).at({ x: SIZE / 2, y: SIZE / 2 });

/** The normal pass of one form on a canvas of bytes. Returns the RGBA bytes of the map, neutral where nothing is drawn. */
function normalPass(draw: (target: MapTarget) => void): Uint8ClampedArray {
  const px = SIZE * SCALE;
  const data = new Uint8ClampedArray(px * px * 4);
  const ctx = {
    canvas: { width: px, height: px },
    getTransform: () => ({ a: SCALE, b: 0, c: 0, d: SCALE, e: 0, f: 0 }),
    getImageData: () => ({ data }),
    putImageData: () => {},
  } as unknown as CanvasRenderingContext2D;
  draw(new MapTarget(ctx, 'normal'));
  return data;
}

const tubeMap = (points: Vec3[], width = 10) => normalPass((target) => new Tube(points, width).drawMap(target, cam, { kind: 'normal', convention: 'y-up' }));

/** What the map of a form says about its surface. */
function measure(data: Uint8ClampedArray) {
  const px = SIZE * SCALE;
  const surface: { x: number; y: number; n: [number, number, number] }[] = [];
  const at = new Map<number, [number, number, number]>();
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const i = (y * px + x) * 4;
      if (data[i] === 128 && data[i + 1] === 128 && data[i + 2] >= 254) continue; // neutral, or nothing answered
      const n = decodeNormal(data[i], data[i + 1], data[i + 2]) as [number, number, number];
      surface.push({ x, y, n });
      at.set(y * px + x, n);
    }
  }
  const lifted = surface.filter((p) => p.n[2] < 0.12).length / Math.max(1, surface.length);
  let biggest = 0;
  let jumps = 0;
  for (const p of surface) {
    for (const q of [at.get(p.y * px + p.x + 1), at.get((p.y + 1) * px + p.x)]) {
      if (!q) continue;
      const angle = Math.acos(Math.min(1, Math.max(-1, p.n[0] * q[0] + p.n[1] * q[1] + p.n[2] * q[2])));
      biggest = Math.max(biggest, angle);
      if (angle > 1.0) jumps++;
    }
  }
  const xs = surface.map((p) => p.x);
  const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
  const mean = (list: typeof surface) => list.reduce((s, p) => s + p.n[0], 0) / Math.max(1, list.length);
  return {
    count: surface.length,
    lifted,
    biggest,
    jumps: jumps / Math.max(1, surface.length),
    left: mean(surface.filter((p) => p.x < lo + (hi - lo) / 4)),
    right: mean(surface.filter((p) => p.x > hi - (hi - lo) / 4)),
    at,
  };
}

/** Three points: a first segment, then a second that turns `bend` degrees away from straight on, in the plane that is `plane` degrees round the first segment. */
function bent(bend: number, plane: number, length = 14): Vec3[] {
  const a = vec3(0, 0, 0);
  const dir = norm3(vec3(0.6, 0.3, -0.75));
  const b = add3(a, scale3(dir, length));
  const side = norm3(cross3(dir, vec3(0, 0, 1)));
  const up = cross3(side, dir);
  const p = (plane * Math.PI) / 180;
  const turn = (bend * Math.PI) / 180;
  const away = norm3(add3(scale3(side, Math.cos(p)), scale3(up, Math.sin(p))));
  const next = add3(scale3(dir, Math.cos(turn)), scale3(away, Math.sin(turn)));
  return [a, b, add3(b, scale3(next, length))];
}

const mirrored = (points: Vec3[]) => points.map((p) => vec3(-p.x, p.y, p.z));

let checked = 0;
let worst = { lifted: 0, biggest: 0 };
for (const bend of [90, 170]) {
  for (const plane of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const points = bent(bend, plane);
    const label = `bend ${bend}, plane ${plane}`;
    const forward = tubeMap(points);
    const backward = tubeMap([...points].reverse());
    const left = tubeMap(mirrored(points));
    for (const [name, map] of [['forward', forward], ['reverse', backward], ['mirrored', left]] as const) {
      const m = measure(map);
      assert.ok(m.count > 400, `${label} ${name}: the tube has pixels (${m.count})`);
      // Every pixel agrees with the surface the viewer sees: the side towards the screen's left leans left, the right leans right, only the rim sits at the
      // lifted minimum z, and neighbours do not jump (a nearly folded tube hides part of itself, so there the jump is the one between two layers, not a pinch).
      assert.ok(m.lifted < 0.1, `${label} ${name}: the share of pixels at the lifted minimum z is only the rim (${(m.lifted * 100).toFixed(1)}%)`);
      assert.ok(m.left < -0.02 && m.right > 0.02, `${label} ${name}: the left of the tube leans left (${m.left.toFixed(2)}) and the right leans right (${m.right.toFixed(2)})`);
      assert.ok(m.jumps < 0.03, `${label} ${name}: the neighbours across the tube change smoothly (${(m.jumps * 100).toFixed(2)}% of the pixels jump by more than 1 rad, where it hides part of itself)`);
      worst = { lifted: Math.max(worst.lifted, m.lifted), biggest: Math.max(worst.biggest, m.biggest) };
      checked++;
    }
    // The two directions are one tube: the same normals pixel for pixel, a few where a nearly folded tube hides part of itself aside.
    const f = measure(forward);
    const b = measure(backward);
    let apart = 0;
    for (const [key, n] of f.at) {
      const q = b.at.get(key);
      if (!q) continue;
      if (Math.acos(Math.min(1, n[0] * q[0] + n[1] * q[1] + n[2] * q[2])) > 0.35) apart++;
    }
    assert.ok(apart / f.count < (bend === 90 ? 0.03 : 0.06), `${label}: built from either end the tube has the same normals (${((apart / f.count) * 100).toFixed(1)}% of the pixels differ by more than 0.35 rad)`);
  }
}
console.log(`✔ ${checked} bent tubes: at most ${(worst.lifted * 100).toFixed(1)}% of the pixels at the lifted z`);

// A loft with a bend (a limb that is a round form along a curve) has the same rule: its surface is out, not in.
{
  const ring = (center: Vec3, along: Vec3, radius: number) => {
    const side = norm3(cross3(along, vec3(0, 0, 1)));
    return { center, rx: radius, axes: [side, norm3(cross3(side, along))] as [Vec3, Vec3] };
  };
  const m = measure(normalPass((target) => {
    const centers = [vec3(-2, 0, 2), vec3(0, 0, 0), vec3(7, 0, -6), vec3(14, 1, -9), vec3(20, 2, -3), vec3(22, 2, -1)];
    const radii = [0.01, 4, 5, 6, 5, 0.01];
    const form = new Round(centers.map((c, i) => ring(c, norm3(sub3(centers[Math.min(5, i + 1)], centers[Math.max(0, i - 1)])), radii[i])));
    form.drawMap(target, cam, { kind: 'normal', convention: 'y-up' });
  }));
  assert.ok(m.lifted < 0.1 && m.left < 0 && m.right > 0, `a bent loft is outside in (lifted ${(m.lifted * 100).toFixed(1)}%, left ${m.left.toFixed(2)}, right ${m.right.toFixed(2)})`);
  console.log('✔ a bent loft');
}

console.log('\n✨ bent tube tests passed.\n');
