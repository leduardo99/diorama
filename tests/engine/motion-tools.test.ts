/**
 * The motion tools of @diorama/rig: follow-through of loose parts, a strike with weight, squash and stretch, the sweep of a
 * weapon and a living idle. Every tool is opt-in, so the first block pins what the presets give without them.
 */

import assert from 'node:assert/strict';
import { Frame3, facingYaw, len3, sub3, vec3, type Vec3 } from '@diorama/volume';
import { followThrough, humanoid, idle, locomotion, quadruped, solvePose, type Clip, type FollowSpec, type Pose, type SkeletonSpec } from '@diorama/rig';

console.log('🧪 Checking the motion tools ...\n');

const ORIGIN = vec3(0, 0, 0);
const CANONICAL = Frame3.facing(ORIGIN, 0);
const gapOf = (a: Vec3[], b: Vec3[]): number => Math.max(...a.map((p, i) => len3(sub3(p, b[i]))));
const local = (frame: Frame3, p: Vec3): Vec3 => vec3(p.x * frame.forward.x + p.y * frame.forward.y, p.x * frame.right.x + p.y * frame.right.y, p.z);
/** Phase, in turns, of the first harmonic of a value sampled over one loop: a lag that a flat extreme or a noisy top cannot fake. */
const phaseOf = (values: number[]): number => {
  const sum = (f: (a: number) => number) => values.reduce((s, v, i) => s + v * f((2 * Math.PI * i) / values.length), 0);
  return Math.atan2(sum(Math.sin), sum(Math.cos)) / (2 * Math.PI);
};
const lagOf = (follower: number[], leader: number[]): number => (((phaseOf(follower) - phaseOf(leader)) % 1) + 1) % 1;

// --- Follow-through ----------------------------------------------------------------------------------------------

const down = () => vec3(0, 0, -1);
/** A cloth strip over the front of the left thigh of a biped. */
const STRIP: FollowSpec = {
  root: p => { const h = p.joints['legL.hip']; return vec3(h.x + 6.5, h.y, h.z); },
  rest: down,
  length: 20,
  clear: [
    { from: p => p.joints['legL.hip'], to: p => p.joints['legL.knee'], radius: 5 },
    { from: p => p.joints['legL.knee'], to: p => p.joints['legL.ankle'], radius: 4.5 },
  ],
};
/** A charm under the neck of a quadruped, and a tuft behind its head. */
const CHARM: FollowSpec = { root: p => { const n = p.joints.neck; return vec3(n.x + 1, n.y, n.z - 5); }, rest: down, length: 7, segments: 3 };
/** A braid from the back of a biped's head. */
const BRAID: FollowSpec = { root: p => { const h = p.joints.head; return vec3(h.x - 6, h.y, h.z); }, rest: () => vec3(-0.5, 0, -1), length: 20, segments: 6 };

const biped = humanoid();
const beast = quadruped();
/** The biped's walk with the hips swinging over the standing leg, so what hangs from them has something to follow. */
const swaying = (s: SkeletonSpec, by = 2): Clip => {
  const base = locomotion(s, 'walk');
  return { ...base, drive: t => { const d = base.drive(t); return { ...d, root: [0, -by * Math.sin(2 * Math.PI * (t + 0.05)), 0] }; } };
};

{
  const cases: [SkeletonSpec, Clip, FollowSpec][] = [
    ...['walk', 'run'].flatMap(g => [[biped, locomotion(biped, g), STRIP], [biped, locomotion(biped, g), BRAID], [beast, locomotion(beast, g), CHARM]] as [SkeletonSpec, Clip, FollowSpec][]),
    [biped, idle(biped), STRIP], [biped, idle(biped), BRAID], [beast, idle(beast), CHARM], [biped, swaying(biped), STRIP], [biped, swaying(biped), BRAID],
  ];
  for (const [skeleton, clip, spec] of cases) {
    const name = `${skeleton.name} ${clip.name}, a part of ${spec.length}`;
    const path = followThrough(skeleton, clip, spec);
    const times = Array.from({ length: 48 }, (_, i) => i / 48);
    const inOrder = times.map(t => path(t, CANONICAL));
    const again = followThrough(skeleton, { ...clip }, { ...spec });
    for (const i of [...times.keys()].reverse()) assert.deepEqual(again(times[i], CANONICAL), inOrder[i], `${name}: the same points in any order of sampling`);
    for (let d = 0; d < 8; d++) {
      const frame = Frame3.facing(ORIGIN, facingYaw(d, 8));
      assert.ok(gapOf(path(0.3, frame).map(p => local(frame, p)), path(0.3, CANONICAL)) < 1e-9, `${name}: the same motion in facing ${d}`);
    }
    // t = 1 is the end of the recorded cycle, so this is the hitch a player would see at the seam.
    const seam = gapOf(path(0, CANONICAL), path(1, CANONICAL));
    assert.ok(seam < 0.05, `${name}: the loop closes, gap ${seam.toFixed(3)}`);
    const segment = spec.length / (spec.segments ?? 5);
    for (const t of times) {
      const pose = solvePose(skeleton, CANONICAL, clip.drive(t));
      const pts = path(t, CANONICAL);
      assert.ok(len3(sub3(pts[0], spec.root(pose))) < 0.02, `${name}: it stays attached at t ${t}`);
      for (let i = 1; i < pts.length; i++) {
        const d = sub3(pts[i], pts[i - 1]);
        assert.ok(Math.abs(len3(d) / segment - 1) < 0.01, `${name}: segment ${i} keeps its length at t ${t}`);
        if (i > 1) {
          const e = sub3(pts[i - 1], pts[i - 2]);
          const bend = (Math.acos(Math.min(1, (d.x * e.x + d.y * e.y + d.z * e.z) / (len3(d) * len3(e)))) * 180) / Math.PI;
          assert.ok(bend <= 35.5, `${name}: the bend stays inside the limit, ${bend.toFixed(1)} at t ${t}`);
        }
        for (const c of spec.clear ?? []) {
          const inside = c.radius - distanceTo(pts[i], c.from(pose), c.to(pose));
          assert.ok(inside <= 0.2, `${name}: point ${i} is ${inside.toFixed(2)} inside the leg at t ${t}`);
        }
      }
    }
  }
}

function distanceTo(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub3(b, a);
  const ap = sub3(p, a);
  const u = Math.max(0, Math.min(1, (ap.x * ab.x + ap.y * ab.y + ap.z * ab.z) / (ab.x ** 2 + ab.y ** 2 + ab.z ** 2)));
  return len3(sub3(p, vec3(a.x + ab.x * u, a.y + ab.y * u, a.z + ab.z * u)));
}

{
  // A flat cloth hung beside the thigh is lifted by it although its middle line never meets the leg.
  const beside: FollowSpec = { ...STRIP, root: p => { const h = p.joints['legL.hip']; return vec3(h.x + 6.5, h.y + 6, h.z); } };
  const reach = (wide: number) => { const f = followThrough(biped, locomotion(biped, 'walk'), { ...beside, clear: beside.clear!.map(c => ({ ...c, wide })) }); return Math.max(...Array.from({ length: 24 }, (_, i) => f(i / 24, CANONICAL)[5].x)); };
  assert.ok(reach(4) > reach(0) + 4, 'the width of a flat part counts against the leg');
}

{
  // The tip answers the hips late: at least one frame of an 8-frame walk, and it travels further than they do.
  const clip = swaying(biped);
  const free: FollowSpec = { root: (p: Pose) => p.joints.pelvis, rest: down, length: 20 };
  const path = followThrough(biped, clip, free);
  const across = Array.from({ length: 96 }, (_, i) => path(i / 96, CANONICAL)).map(pts => ({ root: pts[0].y, tip: pts[pts.length - 1].y }));
  const lag = lagOf(across.map(a => a.tip), across.map(a => a.root));
  assert.ok(lag >= 1 / 8 && lag < 0.75, `the tip lags the hips by ${lag.toFixed(3)} of the loop`);
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  assert.ok(spread(across.map(a => a.tip)) > 1.5, 'the tip sways enough to be seen');
  // The ground speed blows it back, and a one-shot clip starts at rest.
  const meanX = (c: Clip) => { const f = followThrough(biped, c, free); return Array.from({ length: 32 }, (_, i) => { const p = f(i / 32, CANONICAL); return p[5].x - p[0].x; }).reduce((s, v) => s + v, 0) / 32; };
  assert.ok(meanX(clip) < meanX({ ...clip, speed: 0 }) - 2, 'the air of the ground speed blows the part back');
  const still = followThrough(biped, { ...idle(biped), loop: false, drive: () => ({}) }, free);
  assert.ok(gapOf(still(0, CANONICAL), still(1, CANONICAL)) < 0.05, 'a body that does not move leaves the part still');
  assert.ok(followThrough(biped, clip, { ...free, drag: 0, stiffness: 0, length: 40 })(0, CANONICAL).length, 'a long rope with no damping of its own still closes');
  assert.throws(() => followThrough(biped, clip, { ...free, stiffness: 1e8 }), /"walk" of "humanoid" does not close/, 'a part that never repeats is an error that names the clip');
  console.log(`✔ Follow-through: attached, exact lengths, closed loops, the tip ${lag.toFixed(2)} of a loop behind the hips.`);
}

console.log('✨ motion tools tests passed.\n');
