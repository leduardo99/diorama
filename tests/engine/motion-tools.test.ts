/**
 * The motion tools of @diorama/rig: follow-through of loose parts, a strike with weight, squash and stretch, the sweep of a
 * weapon and a living idle. Every tool is opt-in, so the first block pins what the presets give without them.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Camera, Frame3, add3, directionName, facingYaw, len3, scale3, sub3, vec3, type Vec3 } from '@diorama/volume';
import {
  BEAT, EVENTS, beat, beatFor, bite, checkClip, defineCharacterAsset, defineClip, drawCharacterFrame, followThrough, headForward, humanoid, idle, locomotion, mannequinSkin,
  quadruped, slash, solvePose, strikeCheck, strikeStep, sweepRibbon, type Clip, type FollowSpec, type Pose, type SkeletonSpec, type SkinKit, type SocketTable,
} from '@diorama/rig';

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

// --- Without the options, nothing moved --------------------------------------------------------------------------

{
  // Rounded far above the last bits of a sine, which differ from one processor to another, and far below a pixel.
  const digest = (value: unknown, digits: number): string =>
    createHash('sha256').update(JSON.stringify(value, (_, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(digits)) + 0 : v))).digest('hex').slice(0, 16);
  const drives = (clip: Clip) => digest(Array.from({ length: 97 }, (_, i) => clip.drive(i / 97)), 7);
  const drawn = (skeleton: SkeletonSpec, clip: Clip): string => {
    const calls: unknown[] = [];
    const ctx = new Proxy({}, { get: (_, name) => (...args: unknown[]) => void calls.push([name, ...args]), set: (_, name, value) => calls.push([name, value]) > 0 }) as CanvasRenderingContext2D;
    const style = { ramp: { lit: '#ccc', base: '#888', dark: '#444' }, stroke: { width: 1, color: '#000' } };
    for (const facing of [0, 1]) drawCharacterFrame(ctx, { skeleton, clip, skin: mannequinSkin(style), camera: new Camera(), pivot: { x: 48, y: 96 }, shadow: '#000' }, 0.3, facingYaw(facing, 8));
    return digest(calls, 4);
  };
  const h = humanoid();
  const q = quadruped();
  // Taken from the code before the motion tools existed: a change here changes sheets that never asked for one.
  const before: [string, string, string][] = [
    ['slash', drives(slash(h)), '6a7b6a9e3067f122'], ['bite', drives(bite(q)), 'd528311d705d293b'], ['idle, two legs', drives(idle(h)), '8f6561d7f88a20f5'], ['idle, four legs', drives(idle(q)), '5143fdcbaa48f7fe'],
    ['idle with options', drives(idle(h, { seconds: 1.6, breath: 1, sway: 0.8 })), '258a9de21fccbbbe'], ['the block-out in an idle', drawn(h, idle(h)), '2159587c74f67262'], ['the block-out in a slash', drawn(h, slash(h)), 'ad451204ba9489f9'], ['the block-out in a bite', drawn(q, bite(q)), 'd2f7ce211ce3827b'],
  ];
  for (const [name, now, then] of before) assert.equal(now, then, `${name}: the same as before the motion tools`);
  console.log('✔ The presets and the block-out skin give what they gave.');
}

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

// --- A strike with weight -----------------------------------------------------------------------------------------

const BLADE = 30;
const bladeAt = (p: Pose, along: number): Vec3 => {
  const [yaw, pitch] = [p.extra.weaponYaw ?? 0.6, p.extra.weaponPitch ?? -0.15];
  return add3(p.joints['armR.hand'], scale3(p.frame.dir(Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)), along));
};
const tipOf = (p: Pose): Vec3 => bladeAt(p, BLADE);
const poseOf = (clip: Clip, t: number, frame = CANONICAL): Pose => solvePose(biped, frame, clip.drive(t));

{
  for (const frames of [8, 9, 10, 12, 16, 24]) {
    const b = beatFor(frames);
    for (const at of [b.apex, b.strike, b.extreme, b.hold, b.settle, b.rest!]) assert.ok(Math.abs(at * frames - Math.round(at * frames)) < 1e-9, `beatFor(${frames}): every time falls on a frame`);
    assert.ok(0 < b.apex && b.apex <= b.strike && b.strike < b.extreme && b.extreme < b.hold && b.hold < b.settle && b.settle < b.rest!, `beatFor(${frames}): in order`);
    const clip = slash(biped, b, 0.5);
    const check = strikeCheck(biped, clip, frames, tipOf);
    const strike = check.shares.slice(-3);
    assert.ok(check.frames >= 3, `beatFor(${frames}): the strike takes ${check.frames} frames`);
    assert.ok(check.largestShare <= 0.5, `beatFor(${frames}): no frame takes more than half of the way, ${check.largestShare.toFixed(2)}`);
    assert.ok(strike[1] > strike[0] && strike[1] > strike[2], `beatFor(${frames}): the middle frame is the fastest, ${strike.map(v => v.toFixed(2)).join(' ')}`);
    assert.deepEqual([check.hitFrame, check.extremeFrame], [Math.round(b.extreme * frames), Math.round(b.extreme * frames)], `beatFor(${frames}): the hit is on the extreme frame`);
    assert.equal(beat(b.extreme, b, 0, -1, 5, 4), 5, `beatFor(${frames}): the extreme frame shows the extreme`);
    assert.equal(beat((frames - 1) / frames, b, 0, -1, 5, 4), 0, `beatFor(${frames}): the last frame is back at rest`);
  }
  // A hit event after the edge has stopped is told apart from the frame it stopped on, and does not stretch the strike.
  const late = slash(biped, beatFor(16), 0.5);
  const on = strikeCheck(biped, late, 16, tipOf);
  const off = strikeCheck(biped, { ...late, events: late.events.map(e => ({ ...e, t: e.t + 1 / 16 })) }, 16, tipOf);
  assert.deepEqual([off.hitFrame, off.extremeFrame, off.frames], [on.hitFrame + 1, on.extremeFrame, on.frames], 'a late hit is seen as late');
  assert.throws(() => beatFor(4), /needs 8/, 'too few frames is an error that names how many it takes');
  assert.throws(() => beatFor(12, { windup: 6 }), /needs 14/);
  assert.throws(() => beatFor(12, { strike: 2 }), /"strike" is a whole number of frames, 3 or more/);
  assert.ok(strikeCheck(biped, slash(biped), 12, tipOf).largestShare > 0.7, 'the default beat at 12 frames is the jump this replaces');
  assert.throws(() => strikeCheck(biped, idle(biped), 12, tipOf), /has no "hit" event/);
  assert.equal(beat(0.3, BEAT, 0, -1, 5, 4), beat(0.3, { ...BEAT }, 0, -1, 5, 4));
  console.log('✔ beatFor: on the frames of the sheet, three frames of strike, the middle one fastest.');
}

{
  const b = beatFor(12);
  const step = strikeStep(biped, b, { turn: 12 });
  const thrust = defineClip({
    name: 'thrust', kind: 'attack', seconds: 0.5, events: [{ t: b.extreme, name: EVENTS.hit }],
    drive: t => ({ ...step.drive(t), arms: { armR: { target: step.carry(t, [beat(t, b, 8, -2, 24, 21), 7, 52]) } } }),
  });
  const still = poseOf(idle(biped), 0).joints;
  for (const clip of [slash(biped, b, 0.5, { step: true }), slash(biped, b, 0.5, { step: { distance: 14, turn: 30 }, stretch: 0.06 }), thrust]) {
    const check = checkClip(biped, clip);
    assert.ok(check.boneDrift < 0.05, `${clip.name}: bones keep their length, ${check.boneDrift}`);
    assert.deepEqual(check.warnings, [], `${clip.name}: a clean clip`);
    const foot = (leg: string, t: number) => poseOf(clip, t).joints[`${leg}.foot`];
    const times = Array.from({ length: 241 }, (_, i) => i / 240);
    for (const t of times) assert.ok(len3(sub3(foot('legR', t), foot('legR', 0))) < 0.05, `${clip.name}: the back foot stays put at t ${t}`);
    for (const t of times.filter(t => t >= b.extreme - b.frame! && t <= b.hold)) assert.ok(len3(sub3(foot('legL', t), foot('legL', b.extreme))) < 0.05, `${clip.name}: the front foot stays where it landed at t ${t}`);
    assert.ok(Math.max(...times.map(t => foot('legL', t).z)) > 4, `${clip.name}: the front foot lifts`);
    assert.ok(foot('legL', b.extreme).x > foot('legL', 0).x + 10, `${clip.name}: and lands forward`);
    // The parts lead each other: when the hand starts to strike, the hips are under way.
    const x = (joint: string, t: number) => poseOf(clip, t).joints[joint].x;
    assert.ok(x('pelvis', b.strike) - x('pelvis', b.apex) > 2, `${clip.name}: the hips go first`);
    assert.ok(x('pelvis', b.extreme) > x('pelvis', 0) + 7, `${clip.name}: the weight goes with the blow`);
    assert.ok(poseOf(clip, b.extreme).joints.pelvis.z < still.pelvis.z - 2, `${clip.name}: and sinks on it`);
  }
  // From the idle and back to it: the cut to the idle does not jump. The arms of the slash are solved to the hand of the
  // idle, nearly straight, which gives them away by less than a unit.
  const clip = slash(biped, b, 0.5, { step: true, stretch: 0.05 });
  for (const t of [0, 11 / 12]) for (const [joint, at] of Object.entries(poseOf(clip, t).joints)) assert.ok(len3(sub3(at, still[joint])) < 0.8, `slash: ${joint} at t ${t.toFixed(2)} is where the idle holds it, ${len3(sub3(at, still[joint])).toFixed(2)} away`);
  assert.equal(clip.drive(0).stretch, 1);
  assert.throws(() => strikeStep(biped, b, { leg: 'tail' }), /has no leg "tail"/);
  console.log('✔ strikeStep: planted feet, the hips first, and the idle at both ends.');
}

{
  const plain = new Camera({ origin: { x: 10, y: 20 }, scale: 1.5 });
  const lunge = slash(biped, beatFor(12), 0.5, { step: true });
  const points = Object.values(poseOf(lunge, 0.5, Frame3.facing(ORIGIN, 1)).joints);
  assert.deepEqual(points.map(p => plain.stretched(1, 20).project(p)), points.map(p => plain.project(p)), 'a stretch of 1 is the same projection to the last bit');
  for (const amount of [1.1, 0.9]) {
    const cam = plain.stretched(amount, 20);
    for (const facing of [0, 6]) {
      const pose = poseOf(lunge, 0.5, Frame3.facing(ORIGIN, facingYaw(facing, 8)));
      for (const leg of ['legL.foot', 'legR.foot']) {
        const [a, b] = [plain.project(pose.joints[leg]), cam.project(pose.joints[leg])];
        assert.ok(Math.abs(a.x - b.x) < 0.1 && Math.abs(a.y - b.y) < 0.1, `stretch ${amount}: ${leg} keeps its place facing ${directionName(facing, 8)}`);
      }
    }
    const tall = (c: Camera) => c.project(ORIGIN).y - c.project(vec3(0, 0, 70)).y;
    assert.ok(Math.abs(tall(cam) / tall(plain) - amount) < 1e-9, `stretch ${amount}: the height follows`);
    const wide = (c: Camera) => c.project(vec3(9, 0, 58)).x - c.project(vec3(-9, 0, 58)).x;
    assert.ok(Math.abs(wide(cam) / wide(plain) - 1 / Math.sqrt(amount)) < 1e-9, `stretch ${amount}: the width answers, so the volume stays`);
    assert.deepEqual(cam.at({ x: 0, y: 0 }).stretch, { amount, ramp: 20 }, 'a placed camera keeps its stretch');
  }
  assert.throws(() => plain.stretched(1.4, 20), /between 0.8 and 1.25, got 1.4/);
  assert.throws(() => plain.stretched(0.7, 20), /between 0.8 and 1.25/);

  // The sockets of a stretched frame are where its skin draws them.
  const clip = defineClip({ name: 'up', kind: 'emote', seconds: 1, drive: () => ({ stretch: 1.1 }) });
  let drawn: Camera | undefined;
  const sheet = defineCharacterAsset({ skeleton: biped, clip, skin: (_o, _p, kit) => void (drawn = kit.camera), camera: new Camera(), width: 96, height: 112, frames: 2, directions: 1, pivot: { x: 48, y: 96 }, sockets: { hand: p => p.joints['armR.hand'] } });
  const table = (sheet.data as { sockets: SocketTable }).sockets;
  drawCharacterFrame({} as CanvasRenderingContext2D, { skeleton: biped, clip, skin: (_o, _p, kit) => void (drawn = kit.camera), camera: new Camera(), pivot: { x: 48, y: 96 } }, 0);
  const hand = drawn!.project(poseOf(clip, 0, Frame3.facing(ORIGIN, facingYaw(0, 1))).joints['armR.hand']);
  const [x, y] = table.frames.frame_0[table.names.indexOf('hand')];
  assert.ok(Math.abs(x - hand.x) <= 0.051 && Math.abs(y - hand.y) <= 0.051, 'a socket follows the stretch');

  // The contact shadow lies on the floor as it is, and reaches after the hips only when it is asked to.
  const shadow = (clip: Clip, t: number, options: { shadowFollows?: boolean }) => {
    const xs: number[] = [];
    const ctx = new Proxy({}, { get: (_, name) => (x: unknown) => void (name === 'lineTo' && xs.push(x as number)), set: () => true }) as CanvasRenderingContext2D;
    drawCharacterFrame(ctx, { skeleton: biped, clip, skin: () => {}, camera: new Camera(), pivot: { x: 48, y: 96 }, shadow: '#000', ...options }, t, 0);
    return [Math.min(...xs), Math.max(...xs)].map(x => Math.round(x * 100) / 100);
  };
  const still = shadow(idle(biped), 0, {});
  assert.deepEqual(shadow(clip, 0, {}), still, 'a stretch does not touch the shadow');
  assert.deepEqual(shadow(lunge, 0.5, {}), still, 'a shadow that does not follow stays under the rest pose');
  const [from, to] = shadow(lunge, 0.5, { shadowFollows: true });
  assert.ok(to > still[1] + 8 && Math.abs(from - still[0]) < 0.5, `a shadow that follows reaches under the lunge, ${still} and ${[from, to]}`);
  console.log('✔ Stretch: the height, the width and the sockets follow, the feet stay.');
}

{
  const b = beatFor(12);
  const turn = (p: { x: number; y: number }[], i: number): number => {
    const [ux, uy, vx, vy] = [p[i].x - p[i - 1].x, p[i].y - p[i - 1].y, p[i + 1].x - p[i].x, p[i + 1].y - p[i].y];
    // Two points on the same spot have no direction between them.
    return Math.hypot(ux, uy) < 1e-3 || Math.hypot(vx, vy) < 1e-3 ? 0 : (Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) * 180) / Math.PI;
  };
  for (const [clip, { strike, extreme: hit }] of [[slash(biped, b, 0.5, { step: true, stretch: 0.05 }), b], [slash(biped, b), b], [slash(biped), BEAT]] as const) {
    for (let d = 0; d < 8; d++) {
      const frame = Frame3.facing(ORIGIN, facingYaw(d, 8));
      const kit = (t: number): SkinKit => ({ camera: new Camera().at({ x: 88, y: 118 }), skeleton: biped, clip, t, poseAt: u => solvePose(biped, frame, clip.drive(u)) });
      const spec = { edge: (p: Pose): [Vec3, Vec3] => [bladeAt(p, 12), tipOf(p)], from: strike, to: hit, colors: ['#888', '#fff'] };
      for (const t of [hit - 1 / 12, hit - 1 / 24]) {
        const sweep = sweepRibbon(kit(t), spec);
        assert.ok(sweep, `the sweep is there at t ${t.toFixed(2)}`);
        for (const [name, side] of [['outer', sweep.outer], ['inner', sweep.inner]] as const) {
          for (let i = 1; i < side.length - 1; i++) assert.ok(turn(side, i) <= 6, `the ${name} side is smooth facing ${directionName(d, 8)}, ${turn(side, i).toFixed(1)} degrees at ${i} of ${side.length}`);
        }
        const width = sweep.outer.map((p, i) => Math.hypot(p.x - sweep.inner[i].x, p.y - sweep.inner[i].y));
        assert.ok(width[0] < 1e-6, 'a point at its oldest end');
        for (let i = 1; i < width.length; i++) assert.ok(width[i] >= width[i - 1] - 1e-9, 'it only widens towards the weapon');
        const [base, tip] = spec.edge(solvePose(biped, frame, clip.drive(t))).map(p => kit(t).camera.project(p));
        assert.ok(Math.abs(width[width.length - 1] - Math.hypot(tip.x - base.x, tip.y - base.y)) < 1e-6, 'as wide as the edge at the weapon');
        assert.ok(sweep.outer.length < 400, `a handful of points, ${sweep.outer.length}`);
      }
      assert.equal(sweepRibbon(kit(hit), spec), undefined, 'nothing on the extreme');
      assert.equal(sweepRibbon(kit(0), spec), undefined, 'nothing in the wind-up');
    }
  }
  console.log('✔ sweepRibbon: a smooth crescent from a point to the full edge, in every facing.');
}

// --- A living idle ------------------------------------------------------------------------------------------------

{
  const clip = idle(biped, { seconds: 2, shift: 3, glance: 35 });
  const times = Array.from({ length: 193 }, (_, i) => i / 192);
  const rest = poseOf(clip, 0).joints;
  for (const t of times) for (const leg of ['legL.foot', 'legR.foot']) assert.ok(len3(sub3(poseOf(clip, t).joints[leg], rest[leg])) < 1e-9, `the ${leg} stays planted at t ${t}`);
  const check = checkClip(biped, clip);
  assert.deepEqual([check.warnings, check.loopGap], [[], 0], 'the loop closes on a clean clip');
  const hips = times.map(t => poseOf(clip, t).joints.pelvis.y);
  assert.ok(Math.max(...hips) > 2.8 && hips.filter(y => y > 2.4).length > 192 / 4, 'the weight goes over the right foot and rests there');
  assert.ok(Math.abs(poseOf(clip, 0.45).joints.head.y) < 0.4 * poseOf(clip, 0.45).joints.pelvis.y, 'the head stays over the feet');
  const degrees = times.map(t => (Math.atan2(headForward(poseOf(clip, t)).y, headForward(poseOf(clip, t)).x) * 180) / Math.PI);
  assert.ok(degrees.filter(d => Math.abs(d - 35) < 4).length >= 193 / 4, 'the head holds its turn for a quarter of the loop');
  assert.ok(Math.abs(degrees[0]) < 1e-9 && Math.abs(degrees[192]) < 1e-9, 'and is back in front at the seam');
  // At the 16 frames it asks for, no frame takes more than two thirds of the turn.
  const steps = Array.from({ length: 16 }, (_, i) => Math.abs(degrees[((i + 1) % 16) * 12] - degrees[i * 12]));
  assert.ok(Math.max(...steps) < 35 * 0.66, `the turn takes frames, the largest is ${Math.max(...steps).toFixed(0)} degrees`);
  assert.ok(headForward(poseOf(idle(biped, { glance: -30 }), 0.5)).y < 0, 'a negative glance looks to the left');
  assert.equal(poseOf(idle(biped, { shift: 2 }), 0.5).extra.headYaw, undefined, 'no glance, no channel');
  assert.equal(headForward(poseOf(idle(biped), 0.5)), CANONICAL.forward, 'without the channel the head looks ahead');
  // The turned head is drawn turned.
  const count = (c: Clip): string => {
    const calls: unknown[] = [];
    const ctx = new Proxy({}, { get: () => (...a: unknown[]) => void calls.push(a), set: () => true }) as CanvasRenderingContext2D;
    drawCharacterFrame(ctx, { skeleton: biped, clip: c, skin: mannequinSkin({ ramp: { lit: '#ccc', base: '#888', dark: '#444' } }), camera: new Camera(), pivot: { x: 48, y: 96 } }, 0);
    return JSON.stringify(calls);
  };
  const turned = (headYaw?: number) => defineClip({ name: 'look', kind: 'emote', seconds: 1, drive: () => (headYaw === undefined ? {} : { extra: { headYaw } }) });
  assert.notEqual(count(turned(0.6)), count(turned()), 'the block-out turns its head');
  console.log('✔ idle: the weight moves over planted feet, the head looks, holds and comes back.');
}

console.log('✨ motion tools tests passed.\n');
