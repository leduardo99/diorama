/**
 * The painterly finish of volume faces (D-36, D-12, D-13): lock materials painted on the faces of solids. The marks are fixed to the object (no swim over 8 facings),
 * painted in opaque steps of one ramp, at the material's scale, inside the silhouette and in the color pass only. The pure parts run on the fixture's
 * wall with a recording canvas; the last part exports that wall with and without its finish, in each pass, and compares the pixels.
 * Run alone with `npx tsx tests/engine/volume-finish.test.ts`.
 */

import assert from 'node:assert/strict';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Polygon, defineBrush, rampStepFor } from '@diorama/draw';
import {
  Camera, Frame3, Solid, Stage, cameraLightOf, defineSurfacePattern, faceMarks, facingYaw, materialStyle, outlineOf, vec3,
  type FaceMarks, type MaterialLock, type SurfaceFinish, type Vec3, type VolumeStyle,
} from '@diorama/volume';
import { decodePng } from '../../apps/cli/png.js';
import { run } from '../cli/helpers';
import { finishWallParts } from '../fixtures/primitives/src/finish-wall';
import fixtureLock from '../fixtures/primitives/style.lock.json' with { type: 'json' };

console.log('🧪 Checking the painterly finish of volume faces ...\n');

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const sub = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const plus = (a: Vec3, b: Vec3, t = 1): Vec3 => vec3(a.x + b.x * t, a.y + b.y * t, a.z + b.z * t);
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) <= e;
const camera = new Camera({ tilt: 48, heightBoost: 1.2, light: cameraLightOf(fixtureLock) });
const YAWS = Array.from({ length: 8 }, (_, k) => facingYaw(k, 8));

// ---------------------------------------------------------------------------------------------
// 1. The chart of a face.
// ---------------------------------------------------------------------------------------------

{
  const upright = Frame3.facing(vec3(3, -5, 2), 0.7);
  const frames = [upright, upright.profile('front'), upright.profile('side'), upright.pitched(30).rolled(-20)];
  for (const frame of frames) {
    for (const profile of [Polygon.rect(20, 12).toPoints(), Polygon.rect(20, 12).toPoints().reverse()]) {
      const solid = Solid.extrude(frame, profile, 30);
      assert.equal(solid.faces.length, 6);
      for (const face of solid.faces) {
        const { origin, u, v, size } = face.chart!;
        assert.ok(near(dot(u, u), 1) && near(dot(v, v), 1) && near(dot(u, v), 0), 'u and v are unit vectors at a right angle');
        assert.ok(near(dot(cross(u, v), face.normal), 1), 'u x v points out of the face, so nothing is mirrored');
        // The affine map of three projected points sends every corner to its projected point.
        const [o, a, b] = [origin, plus(origin, u), plus(origin, v)].map(p => camera.project(p));
        for (const corner of face.points) {
          const d = sub(corner, origin);
          const [cu, cv] = [dot(d, u), dot(d, v)];
          assert.ok(cu >= -1e-6 && cu <= size![0] + 1e-6 && cv >= -1e-6 && cv <= size![1] + 1e-6, 'the corners lie inside the chart');
          const screen = camera.project(corner);
          assert.ok(Math.hypot(o.x + (a.x - o.x) * cu + (b.x - o.x) * cv - screen.x, o.y + (a.y - o.y) * cu + (b.y - o.y) * cv - screen.y) < 0.01, 'the chart maps a corner to its projected point');
        }
      }
    }
  }
  // A round tower: its facets bend into each other, so they are one strip, `u` running on from facet to facet; a box has a chart for each side.
  const tower = Solid.extrude(Frame3.facing(vec3(0, 0, 0), 0), Polygon.circle(20), 40);
  const strips = new Set(tower.faces.slice(2).map(f => f.chart!.strip));
  assert.equal(strips.size, 1, 'the facets of a round tower share one chart');
  tower.faces.slice(2).forEach((face, k, all) => {
    const next = all[(k + 1) % all.length].chart!;
    const start = dot(sub(face.points[0], face.chart!.origin), face.chart!.u);
    const end = dot(sub(face.points[1], face.chart!.origin), face.chart!.u);
    const other = [all[(k + 1) % all.length].points[0], all[(k + 1) % all.length].points[1]].map(p => dot(sub(p, next.origin), next.u));
    if (k < all.length - 1) assert.ok(near(other[0], end, 1e-6), `facet ${k} ends at u ${end.toFixed(3)}, where the next begins (${other[0].toFixed(3)}); it began at ${start.toFixed(3)}`);
  });
  assert.equal(new Set(Solid.box(upright, 10, 10, 10).faces.slice(2).map(f => f.chart!.strip)).size, 4, 'a side of a box is a strip of its own');
}

// ---------------------------------------------------------------------------------------------
// 2. The materials and the outline of a lock.
// ---------------------------------------------------------------------------------------------

const lock = (): MaterialLock => JSON.parse(JSON.stringify(fixtureLock));
{
  const stone = materialStyle(lock(), 'stone', { seed: 'gate' });
  const colors = fixtureLock.palette.ramps.masonry.map(token => (fixtureLock.palette.tokens as Record<string, string>)[token]);
  assert.deepEqual(stone.finish!.ramp, colors, 'the finish paints with the ramp of the material');
  assert.deepEqual([stone.ramp.dark, stone.ramp.base, stone.ramp.lit], colors.slice(1, 4), 'the faces keep to the inner steps of a ramp of five');
  assert.equal(stone.finish!.first, 1);
  assert.ok(near(stone.finish!.scale!, 80 / 1.7), 'a metre of the pattern comes from the height of the lock\'s character');
  const larger = lock();
  larger.materials!.stone.scale = 1.5;
  assert.ok(near(materialStyle(larger, 'stone').finish!.scale!, (1.5 * 80) / 1.7), 'and `scale` makes it larger');

  assert.throws(() => materialStyle(lock(), 'marble'), /no material "marble"[\s\S]*stone/, 'an unknown material is refused, and the known ones are listed');
  for (const [field, message] of [['ramp', /material "stone" names the ramp "nope"/], ['pattern', /material "stone" names the pattern "nope"[\s\S]*blocks/], ['brush', /material "stone" names the brush "nope"[\s\S]*clean/]] as const) {
    const bad = lock();
    bad.materials!.stone[field] = 'nope';
    assert.throws(() => materialStyle(bad, 'stone'), message, `an unknown ${field} is refused, naming the material`);
  }
}

// ---------------------------------------------------------------------------------------------
// A canvas that records what is painted.
// ---------------------------------------------------------------------------------------------

interface Op { op: 'fill' | 'stroke' | 'clip' | 'gradient' | 'transform' | 'rect'; style?: string; width?: number; alpha: number; mode: string; points: Array<{ x: number; y: number }>; paths: number }
function recorder() {
  const ops: Op[] = [];
  let state = { fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over', lineCap: '', lineJoin: '' };
  const stack: Array<typeof state> = [];
  let points: Op['points'] = [];
  let paths = 0;
  const note = (op: Op['op'], extra: Partial<Op> = {}) => ops.push({ op, alpha: state.globalAlpha, mode: state.globalCompositeOperation, points, paths, ...extra });
  const canvas = {
    save: () => stack.push({ ...state }),
    restore: () => (state = stack.pop()!),
    beginPath: () => { points = []; paths = 0; },
    moveTo: (x: number, y: number) => { points = [...points, { x, y }]; paths++; },
    lineTo: (x: number, y: number) => { points.push({ x, y }); },
    quadraticCurveTo: (_a: number, _b: number, x: number, y: number) => { points.push({ x, y }); },
    bezierCurveTo: (_a: number, _b: number, _c: number, _d: number, x: number, y: number) => { points.push({ x, y }); },
    closePath: () => {},
    fill: () => note('fill', { style: state.fillStyle }),
    stroke: () => note('stroke', { style: state.strokeStyle, width: state.lineWidth }),
    clip: () => note('clip'),
    fillRect: (x: number, y: number) => ops.push({ op: 'rect', style: state.fillStyle, alpha: state.globalAlpha, mode: state.globalCompositeOperation, points: [{ x, y }], paths: 1 }),
    createLinearGradient: () => { note('gradient'); return { addColorStop() {} }; },
    createRadialGradient: () => { note('gradient'); return { addColorStop() {} }; },
    setTransform: () => note('transform'),
    transform: () => note('transform'),
    translate: () => note('transform'),
    scale: () => note('transform'),
    rotate: () => note('transform'),
  };
  for (const key of Object.keys(state) as Array<keyof typeof state>) Object.defineProperty(canvas, key, { get: () => state[key], set: value => { (state as Record<string, unknown>)[key] = value; } });
  return { ctx: canvas as unknown as CanvasRenderingContext2D, ops };
}

const PARTS = Object.keys(finishWallParts(0)) as Array<keyof ReturnType<typeof finishWallParts>>;
const parts = YAWS.map(yaw => finishWallParts(yaw));
const area = (pts: Array<readonly [number, number]>) => Math.abs(pts.reduce((sum, [x, y], k) => { const [p, q] = pts[(k + 1) % pts.length]; return sum + x * q - p * y; }, 0)) / 2;

// ---------------------------------------------------------------------------------------------
// 5. No swim: the same face shows the same marks, at the same place on it, in every facing and on every frame.
// ---------------------------------------------------------------------------------------------

let compared = 0;
/** Numbers to a millionth, so the last bits of a turned frame do not count. */
const rounded = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v)));
/** The place of a mark's points in the object: world points turned back by the facing. */
const inObject = (marks: FaceMarks, yaw: number, cam: Camera, face: { points: Vec3[]; normal: Vec3 }) => {
  // Undo the projection on the plane of the face: solve the screen point for the world point on it, then turn it back.
  const [p0, p1, p2] = face.points;
  const [s0, s1, s2] = [p0, p1, p2].map(p => cam.project(p));
  const det = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y);
  return marks.painted.map(m => m.points.map(([u, v]) => {
    const s = marks.toScreen(u, v);
    const a = ((s.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s.y - s0.y)) / det;
    const b = ((s1.x - s0.x) * (s.y - s0.y) - (s.x - s0.x) * (s1.y - s0.y)) / det;
    const w = plus(plus(p0, sub(p1, p0), a), sub(p2, p0), b);
    return [w.x * Math.cos(-yaw) - w.y * Math.sin(-yaw), w.x * Math.sin(-yaw) + w.y * Math.cos(-yaw), w.z] as const;
  }));
};
for (const name of PARTS) {
  const faces = parts[0][name].solid.faces;
  faces.forEach((_face, index) => {
    const seen = parts.map((facing, k) => ({ yaw: YAWS[k], face: facing[name].solid.faces[index], marks: faceMarks(camera, facing[name].solid.faces, index, facing[name].style.finish!) }));
    const first = seen[0];
    for (const other of seen.slice(1)) {
      assert.deepEqual(rounded(other.marks.marks), rounded(first.marks.marks), `${name}, face ${index}: the same marks on the face in every facing`);
      assert.equal(other.marks.joints, first.marks.joints);
      assert.equal(other.marks.budget, first.marks.budget, `${name}, face ${index}: the budget does not follow the facing`);
      const bodies = (m: FaceMarks) => m.painted.filter(p => p.mark.role !== 'bevel').map(p => p.points);
      if (first.marks.painted.length < first.marks.budget && other.marks.painted.length < other.marks.budget) assert.deepEqual(rounded(bodies(other.marks)), rounded(bodies(first.marks)), `${name}, face ${index}: the same bodies and cracks are painted`);
      compared += other.marks.marks.length;
    }
    // Where the marks lie on the object, read back from the screen: the same points in all the facings that show the face.
    const shown = seen.filter(s => camera.faces(s.face.normal) && s.marks.painted.length > 0);
    const byMark = new Map<string, readonly (readonly number[])[]>();
    for (const s of shown) {
      inObject(s.marks, s.yaw, camera, s.face).forEach((points, k) => {
        const m = s.marks.painted[k].mark;
        const key = JSON.stringify(rounded([m.role, m.points]));
        const before = byMark.get(key);
        if (!before) byMark.set(key, points);
        else points.forEach((p, i) => assert.ok(Math.hypot(p[0] - before[i][0], p[1] - before[i][1], p[2] - before[i][2]) < 1e-3, `${name}, face ${index}: a mark stays where it is on the object`));
      });
    }
  });
}
assert.ok(compared > 2000, `the no-swim check compared marks (${compared})`);
// Four frames of a prop that spins, and one that tumbles with its pattern held to the chart.
{
  const finish = materialStyle(fixtureLock, 'stone', { seed: 'crate' }).finish!;
  const spin = [0, 0.4, 0.8, 1.2].map(yaw => Solid.box(Frame3.facing(vec3(0, 0, 0), yaw), 40, 40, 40));
  const tumble = [0, 30, 60, 90].map(pitch => Solid.box(Frame3.facing(vec3(0, 0, 0), 0.4).pitched(pitch), 40, 40, 40));
  for (const [frames, held] of [[spin, finish], [tumble, { ...finish, turn: 'chart' as const }]] as Array<[Solid[], SurfaceFinish]>) {
    frames[0].faces.forEach((_, index) => {
      const marks = frames.map(solid => JSON.stringify(faceMarks(camera, solid.faces, index, held).marks.map(m => [m.role, m.points.flat().map(x => Math.round(x * 1e6) + 0)])));
      assert.equal(new Set(marks).size, 1, `face ${index} keeps its marks on every frame`);
    });
  }
}
// What reaches the canvas is the affine image of those marks: every filled or stroked point of the finish is a mark's point, or a corner of the clip.
{
  const { solid, style } = parts[1].wall;
  const { ctx, ops } = recorder();
  solid.draw(ctx, camera, style);
  const finishOps = ops.filter(o => o.mode === 'source-atop');
  const points = solid.faces.flatMap((face, index) => {
    if (!camera.faces(face.normal)) return [];
    const m = faceMarks(camera, solid.faces, index, style.finish!);
    return m.painted.flatMap(p => p.points.map(([u, v]) => m.toScreen(u, v)));
  });
  const known = new Set(points.map(p => `${p.x.toFixed(4)},${p.y.toFixed(4)}`));
  const drawn = finishOps.flatMap(o => o.points);
  const strays = drawn.filter(p => !known.has(`${p.x.toFixed(4)},${p.y.toFixed(4)}`));
  assert.ok(known.size > 100 && drawn.length > known.size / 2);
  const ground = solid.faces.filter(f => camera.faces(f.normal)).reduce((sum, f) => sum + f.points.length, 0);
  assert.ok(strays.length <= ground, `only the corners of the painted ground (${ground}) are not points of a mark (${strays.length})`);
}
console.log(`  no swim: the marks of ${PARTS.length} solids are the same, at the same place on each face, over 8 facings\n`);

// ---------------------------------------------------------------------------------------------
// 6. The seed of a face: the finish's seed and the face's place in `faces`.
// ---------------------------------------------------------------------------------------------

{
  const box = Solid.box(Frame3.facing(vec3(0, 0, 0), 0.6), 60, 60, 60);
  const finish = (seed: string) => materialStyle(fixtureLock, 'stone', { seed }).finish!;
  const marksOf = (index: number, seed = 'a', faces = box.faces) => JSON.stringify(rounded(faceMarks(camera, faces, index, finish(seed)).marks));
  const all = box.faces.map((_, index) => marksOf(index));
  assert.equal(new Set(all.slice(2)).size, 4, 'the four sides of a box do not show the same stones');
  assert.notEqual(marksOf(2, 'a'), marksOf(2, 'b'), 'another part of the same material shows other stones');
  assert.equal(marksOf(2, 'a'), marksOf(2, 'a'));
  // The faces in sight change with the facing; what the others show does not.
  const seenIn = (yaw: number) => { const s = Solid.box(Frame3.facing(vec3(0, 0, 0), yaw), 60, 60, 60); return s.faces.flatMap((f, index) => (camera.faces(f.normal) ? [[index, marksOf(index, 'a', s.faces)] as const] : [])); };
  const [here, there] = [seenIn(0.6), seenIn(2.2)];
  assert.notDeepEqual(here.map(([index]) => index), there.map(([index]) => index), 'other faces are in sight');
  for (const [index, marks] of here) for (const [other, same] of there) if (index === other) assert.equal(marks, same, `face ${index} shows the same marks when another face is hidden`);
}

// ---------------------------------------------------------------------------------------------
// 7. Opaque steps of the ramp, one step from the face's own at most.
// ---------------------------------------------------------------------------------------------

{
  defineBrush({ name: 'test-dry', extends: 'chalk', doc: 'a project\'s own brush' });
  const allLit = new Set<number>();
  for (const brush of ['clean', 'ribbon', 'chalk', 'bristle', 'test-dry']) {
    for (const [k, facing] of parts.entries()) {
      if (brush !== 'clean' && k % 3 !== 0) continue;
      for (const name of PARTS) {
        const { solid, style } = facing[name];
        const finish = { ...style.finish!, brush };
        // One face at a time, so each color is held against the step of its face.
        solid.faces.forEach((face, index) => {
          if (!camera.faces(face.normal)) return;
          const { ctx, ops } = recorder();
          solid.pieces(camera, { ...style, finish, stroke: undefined, edge: undefined })[solid.faces.filter(f => camera.faces(f.normal)).indexOf(face)].draw(ctx);
          const step = 1 + rampStepFor(face.normal, { dir: camera.lightDir, ambient: camera.light.ambient }, 3);
          allLit.add(step);
          const allowed = [step - 1, step, step + 1].map(s => finish.ramp[s]);
          const painted = ops.filter(o => o.mode === 'source-atop');
          for (const o of painted) {
            assert.ok(o.op !== 'gradient' && o.op !== 'transform', `${name}/${brush}: no gradient and no transform`);
            if (o.op === 'clip') continue;
            assert.equal(o.alpha, 1, `${name}/${brush}: every mark is opaque`);
            assert.ok(allowed.includes(o.style!), `${name}/${brush}: ${o.style} is the face's step (${finish.ramp[step]}) or one beside it`);
          }
          // Joints one step down, a lit lip one step up, the lip across from it one step down.
          const marks = faceMarks(camera, solid.faces, index, finish);
          if (marks.painted.length && marks.joints) assert.equal(painted.find(o => o.op === 'fill')!.style, finish.ramp[step - 1], `${name}: the joints are one step down`);
          for (const m of marks.painted) {
            if (m.mark.role === 'joint') assert.equal(m.shade, -1, 'a crack is one step down');
            if (m.mark.out) assert.ok(m.shade === 1 || m.shade === -1, 'a painted lip faces the light or turns from it');
          }
          const fills = painted.filter(o => o.op === 'fill').length;
          if (brush === 'clean') assert.ok(fills <= 8, `${name}: one fill for each step and kind of mark (${fills}), not one for each mark`);
        });
      }
    }
  }
  assert.deepEqual([...allLit].sort(), [1, 2, 3], 'the wall shows faces in the three inner steps');

  // Which lips are lit follows the light in the world: the upper edges of a wall, the edges on the light's side of a floor.
  const box = Solid.box(Frame3.facing(vec3(0, 0, 0), Math.PI / 2), 90, 90, 90);
  const finish = materialStyle(fixtureLock, 'stone').finish!;
  const litOuts = (normal: Vec3) => {
    const index = box.faces.findIndex(f => dot(f.normal, normal) > 0.99);
    const marks = faceMarks(camera, box.faces, index, finish);
    const [o, u, v] = [marks.toScreen(0, 0), marks.toScreen(1, 0), marks.toScreen(0, 1)];
    return marks.painted.filter(m => m.mark.out && m.shade === 1).map(({ mark: { out } }) => ({ x: (u.x - o.x) * out![0] + (v.x - o.x) * out![1], y: (u.y - o.y) * out![0] + (v.y - o.y) * out![1] }));
  };
  const wall = litOuts(vec3(0, 1, 0));
  const floor = litOuts(vec3(0, 0, 1));
  assert.ok(wall.length > 3 && wall.every(p => p.x < 0 && p.y < 0), 'on a wall lit from the front left and above, the upper left lip of a stone is lit');
  assert.ok(floor.length > 3 && floor.every(p => p.x < 0 && p.y > 0), 'on a floor, the lip on the light\'s side of the screen (the lower left)');
}

// ---------------------------------------------------------------------------------------------
// 8. At the material's scale: culled under a pixel, within the budget of the face, never half a surface.
// ---------------------------------------------------------------------------------------------

{
  let plain = 0;
  for (const scale of [1, 0.5, 0.25, 0.1]) {
    const cam = camera.at({ x: 0, y: 0 }, scale);
    for (const name of PARTS) {
      const { solid, style } = parts[1][name];
      solid.faces.forEach((face, index) => {
        const finish = style.finish!;
        const marks = faceMarks(cam, solid.faces, index, finish);
        const px = area(face.points.map(p => { const d = sub(p, face.chart!.origin); return [dot(d, face.chart!.u), dot(d, face.chart!.v)] as const; })) * scale * scale;
        assert.equal(marks.budget, Math.ceil(px / 48 - 1e-6), `${name}: one mark for every 48 px of the face`);
        assert.ok(marks.painted.length <= marks.budget, `${name} at ${scale}: ${marks.painted.length} marks, at most ${marks.budget}`);
        for (const m of marks.painted) {
          m.points.forEach(([u, v], k) => {
            assert.ok(near(u, m.mark.points[k][0] * finish.scale!, 1e-6) && near(v, m.mark.points[k][1] * finish.scale!, 1e-6), 'a mark has its world size');
          });
          const across = Math.max(...m.points.flatMap(([u, v]) => m.points.map(([p, q]) => Math.hypot(p - u, q - v)))) * scale;
          assert.ok(across >= 1, `no painted mark is under a pixel (${across.toFixed(2)})`);
          if (m.mark.role === 'body' && m.mark.shape === 'poly') assert.ok((area(m.points) * scale * scale) / across >= 1 - 1e-9, 'and no body is thinner than one');
        }
        if (marks.marks.length && !marks.painted.length) { plain++; assert.equal(marks.joints, false, 'a face too small for its bodies stays plain: no joints without stones'); }
      });
    }
    // On screen a mark is its world size times the scale.
    const [one, small] = [camera, cam].map(c => faceMarks(c, parts[1].wall.solid.faces, 2, parts[1].wall.style.finish!));
    const width = (m: FaceMarks) => Math.hypot(m.toScreen(10, 0).x - m.toScreen(0, 0).x, m.toScreen(10, 0).y - m.toScreen(0, 0).y);
    assert.ok(near(width(small), width(one) * scale, 1e-9), 'the size on screen follows the scale of the camera');
  }
  assert.ok(plain > 0, 'far away, the small faces are plain');

  // A pattern of far too many bodies leaves the face plain; one whose details are too many loses details and never a body.
  const cells = (n: number, extra: number) => (_seed: unknown, _options: unknown, r: { u0: number; v0: number; u1: number; v1: number }) => Array.from({ length: n * n }, (_, k) => {
    const [w, h] = [(r.u1 - r.u0) / n, (r.v1 - r.v0) / n];
    const [x, y] = [r.u0 + (k % n) * w, r.v0 + Math.floor(k / n) * h];
    const cell: [number, number] = [k % n, Math.floor(k / n)];
    return [
      { shape: 'poly' as const, role: 'body' as const, shade: 0 as const, cell, points: [[x, y], [x + 0.9 * w, y], [x + 0.9 * w, y + 0.9 * h], [x, y + 0.9 * h]] as Array<[number, number]> },
      ...Array.from({ length: extra }, () => ({ shape: 'line' as const, role: 'joint' as const, shade: -1 as const, cell, points: [[x, y], [x + 0.8 * w, y + 0.8 * h]] as Array<[number, number]> })),
    ];
  }).flat();
  defineSurfacePattern('test-many', cells(40, 0));
  defineSurfacePattern('test-busy', cells(6, 9));
  const box = Solid.box(Frame3.facing(vec3(0, 0, 0), 0.6), 60, 60, 60);
  const base = materialStyle(fixtureLock, 'stone').finish!;
  assert.equal(faceMarks(camera, box.faces, 2, { ...base, pattern: 'test-many' }).painted.length, 0, '1600 bodies on 60 px are not painted at all');
  const busy = faceMarks(camera, box.faces, 2, { ...base, pattern: 'test-busy' });
  assert.equal(busy.painted.filter(m => m.mark.role === 'body').length, 36, 'every body is painted');
  assert.equal(busy.painted.length, busy.budget, 'and as many details as the budget leaves');
}

// ---------------------------------------------------------------------------------------------
// 9. One outline weight.
// ---------------------------------------------------------------------------------------------

{
  const weighted = lock();
  weighted.outline.weight = 2;
  const ink = fixtureLock.palette.tokens.ink;
  assert.deepEqual(outlineOf(weighted).contour, { width: 2, color: ink }, 'the camera\'s contour takes the weight and the token of the lock');
  const style = materialStyle(weighted, 'stone');
  const strokes = (s: VolumeStyle, contour: ReturnType<typeof outlineOf>['contour']) => {
    const cam = new Camera({ light: cameraLightOf(fixtureLock), contour });
    const stage = new Stage(cam);
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 0), 0.6), 90, 90, 90), s);
    const { ctx, ops } = recorder();
    stage.draw(ctx);
    return ops.filter(o => o.op === 'stroke');
  };
  const lines = strokes({ ...style, finish: { ...style.finish!, seed: 4 } }, outlineOf(weighted).contour);
  assert.ok(lines.some(o => o.style === ink && o.width === 4), 'the contour shows 2 px outside the silhouette');
  assert.ok(lines.some(o => o.style === ink && o.width === 2), 'the outline of a part is 2 px');
  const inner = lines.filter(o => o.mode === 'source-atop');
  assert.ok(inner.length > 0 && inner.every(o => o.width === 1 && o.style !== ink), 'a line inside the surface takes half the weight, in a step of the ramp');

  const without = lock();
  delete without.outline.weight;
  assert.equal(outlineOf(without).contour, undefined, 'a lock with no weight leaves the contour to the theme');
  const plain = strokes(materialStyle(without, 'stone'), undefined);
  assert.ok(plain.some(o => near(o.width!, 1.7)) && plain.some(o => o.width === 1), 'and the widths are the engine\'s own');

  const selective = lock();
  selective.outline = { mode: 'selective', weight: 2 };
  assert.equal((materialStyle(selective, 'stone').stroke as { color: string }).color, fixtureLock.palette.tokens.masonryDeep, 'a selective outline is the darkest step of the material');
  const none = lock();
  none.outline = { mode: 'none' };
  assert.equal(outlineOf(none).contour, false);
  assert.equal(materialStyle(none, 'stone').stroke, undefined, 'and no outline is none');
}

// ---------------------------------------------------------------------------------------------
// 3 and 4. The exported wall, with and without its finish.
// ---------------------------------------------------------------------------------------------

const DIR = join('tests', 'fixtures', `zz-volume-finish-${process.pid}`);
try {
  cpSync('tests/fixtures/primitives', DIR, { recursive: true, filter: from => !/(^|\/)(assets|\.diorama|review|sheets)(\/|$)/.test(from) });
  const sheet = (name: string, code: string) => { cpSync('tests/fixtures/primitives/sheets/props/cube.ts', join(DIR, 'sheets', 'props', `${name}.ts`)); writeFileSync(join(DIR, 'sheets', 'props', `${name}.ts`), `import { finishWallAsset } from '../../src/finish-wall';\nexport default ${code};\n`); };
  sheet('painted', 'finishWallAsset()');
  sheet('bare', 'finishWallAsset(true)');
  for (const pass of ['normal', 'id']) {
    sheet(`painted-${pass}`, `finishWallAsset(false, '${pass}')`);
    sheet(`bare-${pass}`, `finishWallAsset(true, '${pass}')`);
  }
  const exported = run(`npm run --silent export -- ${DIR} --no-cache`);
  assert.equal(exported.code, 0, `the sheets export:\n${exported.stdout}${exported.stderr}`);
  const read = (name: string) => decodePng(readFileSync(join(DIR, 'assets', 'props', `${name}.png`)));
  const [painted, bare] = [read('painted'), read('bare')];
  assert.equal(painted.channels, 4);
  let changed = 0;
  let alphas = 0;
  for (let i = 0; i < painted.pixels.length; i += 4) {
    if (painted.pixels[i + 3] !== bare.pixels[i + 3]) alphas++;
    if (painted.pixels[i] !== bare.pixels[i] || painted.pixels[i + 1] !== bare.pixels[i + 1] || painted.pixels[i + 2] !== bare.pixels[i + 2]) changed++;
  }
  assert.ok(changed > 100000, `the finish paints the faces (${changed} pixels)`);
  assert.equal(alphas, 0, 'and changes the alpha of no pixel');
  for (const pass of ['normal', 'id']) {
    const [a, b] = [read(`painted-${pass}`), read(`bare-${pass}`)];
    assert.ok(Buffer.from(a.pixels).equals(Buffer.from(b.pixels)), `the ${pass} pass does not know the finish`);
  }
} finally {
  rmSync(DIR, { recursive: true, force: true });
}

console.log('✨ @diorama/volume finish tests passed.\n');
