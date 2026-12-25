/**
 * motion-figure: the character that puts the motion tools of the rig through the image gate. It is the block-out body with a
 * face plate, so a turned head can be seen, two loose parts drawn from `followThrough` (a sash over the right thigh and a braid)
 * and a blade whose strike uses `beatFor`, a step, a small stretch and `sweepRibbon`. It exists to be measured and watched, not to look like anything.
 */

import { alpha } from '@diorama/draw';
import { beatFor, defineCharacter, followThrough, headForward, humanoid, idle, locomotion, mannequinSkin, partFrame, slash, sweepRibbon, type Clip, type FollowSpec, type Pose, type Skin } from '@diorama/rig';
import { Round, Tube, add3, scale3, sub3, type Vec3 } from '@diorama/volume';
import { CAMERA, PALETTES, RAMPS, VOLUMES } from '../theme';

const skeleton = humanoid();

/** A point of the pose moved by an offset in the creature's own frame. */
const off = (pose: Pose, joint: string, forward: number, side: number, up: number): Vec3 => add3(pose.joints[joint], pose.frame.dir(forward, side, up));

const SASH: FollowSpec = {
  root: pose => off(pose, 'legR.hip', 5, 0.4, 1),
  rest: pose => pose.frame.dir(0, 0, -1),
  length: 19,
  stiffness: 110,
  clear: [
    { from: pose => pose.joints['legR.hip'], to: pose => pose.joints['legR.knee'], radius: 3.6, wide: 4 },
    { from: pose => pose.joints['legR.knee'], to: pose => pose.joints['legR.ankle'], radius: 3.2, wide: 4 },
  ],
};

const BRAID: FollowSpec = {
  root: pose => add3(pose.joints.head, scale3(headForward(pose), -7)),
  rest: pose => add3(pose.frame.dir(0, 0, -1), scale3(headForward(pose), -0.2)),
  length: 22,
  segments: 6,
  stiffness: 90,
  drag: 2.2,
  limit: 24,
  clear: [{ from: pose => off(pose, 'chest', 0, 0, 4), to: pose => pose.joints.pelvis, radius: 8.5 }],
};

const STRIKE_FRAMES = 12;
const BEAT12 = beatFor(STRIKE_FRAMES);

/** Points along the blade, by distance from the hand. The angles of a clip that says nothing are those a slash rests on. */
function blade(pose: Pose, ...along: number[]): Vec3[] {
  const yaw = pose.extra.weaponYaw ?? 0.6;
  const pitch = pose.extra.weaponPitch ?? -0.15;
  const dir = pose.frame.dir(Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch));
  return along.map(d => add3(pose.joints['armR.hand'], scale3(dir, d)));
}
const BLADE_TIP = 30;

const body = mannequinSkin(VOLUMES.cloth, VOLUMES.skin);

const skin: Skin = (object, pose, kit) => {
  body(object, pose, kit);
  // Broad shoulders: the turn of the upper body reads from every side.
  object.add(new Tube([pose.joints['armL.shoulder'], pose.joints['armR.shoulder']], 8.5), VOLUMES.stone);
  const { forward, right } = pose.frame;

  // The face: a plate and a nose on the front of the head. From the side they are as deep as the head, so the bias decides.
  const head = pose.joints.head;
  const look = headForward(pose);
  const face = partFrame(add3(head, scale3(look, 5.4)), look);
  object.add(Round.ellipsoid(face, 3, 4.4, 4.2), VOLUMES.skin, { bias: 0.5 });
  object.add(Round.ellipsoid(partFrame(add3(head, scale3(look, 9)), look), 2.2, 1.3, 1.5), VOLUMES.accent, { bias: 0.6 });

  // The blade: a grip through the hand, a guard and a tapered edge.
  const [pommel, guard, low, tip] = blade(pose, -4, 3.5, 4.5, BLADE_TIP);
  const steel = new Tube([low, tip], { start: 4.2, end: 1.6 });
  object.add(steel, VOLUMES.metal);
  object.add(new Tube([pommel, guard], 2.6), VOLUMES.wood);
  object.add(Round.ellipsoid(partFrame(guard, pose.frame.up), 1.6, 3, 3), VOLUMES.accent);
  object.add(Round.ellipsoid(partFrame(pose.joints['armR.hand'], forward), 2.8, 2.6, 2.6), VOLUMES.skin);
  if (kit.clip.kind === 'attack') {
    const edge = (p: Pose): [Vec3, Vec3] => { const [base, end] = blade(p, 13, BLADE_TIP); return [base, end]; };
    const sweep = sweepRibbon(kit, { edge, from: BEAT12.strike, to: BEAT12.extreme, colors: [RAMPS.metal.base, RAMPS.metal.lit, PALETTES.white] });
    if (sweep) object.custom(sweep.at, sweep.draw, { on: steel });
  }

  // A flat cloth seen from the front is wide and from the side thin.
  const flat = (wide: number, thin: number) => wide * Math.abs(right.x) + thin * Math.abs(forward.x);
  const sash = followThrough(kit.skeleton, kit.clip, SASH)(kit.t, pose.frame);
  object.add(new Tube(sash, t => flat(5.5 + 2 * t, 2.2)), VOLUMES.accent);

  const braid = followThrough(kit.skeleton, kit.clip, BRAID)(kit.t, pose.frame);
  const rope = new Tube(braid, t => 4.6 - 1.8 * t);
  object.add(rope, VOLUMES.wood);
  const end = braid[braid.length - 1];
  const before = braid[braid.length - 2];
  object.add(Round.ellipsoid(partFrame(end, sub3(end, before)), 2.4, 2, 2), VOLUMES.accent, { on: rope });
};

const TAU = Math.PI * 2;

/** The preset walk with the hips carried over the standing leg, and the chest a part of the way: what the loose parts answer to. */
function walk(): Clip {
  const base = locomotion(skeleton, 'walk');
  return {
    ...base,
    drive(t) {
      const drive = base.drive(t);
      const over = -2.8 * Math.sin(TAU * (t + 0.05));
      const [forward, , up] = drive.trunk!.chest;
      return { ...drive, trunk: { ...drive.trunk, pelvis: [0, over, drive.trunk!.pelvis[2]], chest: [forward, over * 0.7, up], neck: [drive.trunk!.neck[0], over * 0.75, drive.trunk!.neck[2]], head: [drive.trunk!.head[0], over * 0.8, drive.trunk!.head[2]] } };
    },
  };
}

export const character = defineCharacter({
  name: 'motion-figure',
  skeleton,
  skin,
  camera: CAMERA,
  width: 176,
  height: 160,
  frames: 8,
  directions: 8,
  pivot: { x: 88, y: 118 },
  shadow: alpha(PALETTES.ink, 0.35),
  shadowFollows: true,
  clips: {
    idle: { clip: idle(skeleton, { seconds: 2, breath: 0.9, shift: 4, glance: 40 }), frames: 16 },
    walk: walk(),
    strike: { clip: slash(skeleton, BEAT12, 0.5, { step: true, stretch: 0.05 }), frames: STRIKE_FRAMES },
  },
});
