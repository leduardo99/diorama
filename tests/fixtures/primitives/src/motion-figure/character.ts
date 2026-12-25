/**
 * motion-figure: the character that puts the motion tools of the rig through the image gate. It is the block-out body with a
 * face plate, so a turned head can be seen, and two loose parts drawn from `followThrough`: a sash over the left thigh and a
 * braid. It exists to be measured and watched, not to look like anything.
 */

import { alpha } from '@diorama/draw';
import { defineCharacter, followThrough, humanoid, locomotion, mannequinSkin, partFrame, type Clip, type FollowSpec, type Pose, type Skin } from '@diorama/rig';
import { Round, Tube, add3, norm3, scale3, vec3, type Vec3 } from '@diorama/volume';
import { CAMERA, PALETTES, VOLUMES } from '../theme';

const skeleton = humanoid();

/** A point of the pose moved by an offset in the creature's own frame. */
const off = (pose: Pose, joint: string, forward: number, side: number, up: number): Vec3 => add3(pose.joints[joint], pose.frame.dir(forward, side, up));

const SASH: FollowSpec = {
  root: pose => off(pose, 'legL.hip', 5, -0.4, 1),
  rest: pose => pose.frame.dir(0, 0, -1),
  length: 19,
  stiffness: 110,
  clear: [
    { from: pose => pose.joints['legL.hip'], to: pose => pose.joints['legL.knee'], radius: 3.6, wide: 4 },
    { from: pose => pose.joints['legL.knee'], to: pose => pose.joints['legL.ankle'], radius: 3.2, wide: 4 },
  ],
};

const BRAID: FollowSpec = {
  root: pose => off(pose, 'head', -7, 0, 0),
  rest: pose => pose.frame.dir(-0.2, 0, -1),
  length: 22,
  segments: 6,
  stiffness: 24,
  drag: 2.2,
  limit: 24,
  clear: [{ from: pose => off(pose, 'chest', 0, 0, 4), to: pose => pose.joints.pelvis, radius: 8.5 }],
};

const body = mannequinSkin(VOLUMES.cloth, VOLUMES.skin);

const skin: Skin = (object, pose, kit) => {
  body(object, pose, kit);
  const { forward, right } = pose.frame;

  // The face: a plate and a nose on the front of the head.
  const head = pose.joints.head;
  const face = partFrame(add3(head, scale3(forward, 5.4)), forward);
  object.add(Round.ellipsoid(face, 3, 4.4, 4.2), VOLUMES.skin);
  object.add(Round.ellipsoid(partFrame(add3(head, scale3(forward, 9)), forward), 2.2, 1.3, 1.5), VOLUMES.accent);

  // A flat cloth seen from the front is wide and from the side thin.
  const flat = (wide: number, thin: number) => wide * Math.abs(right.x) + thin * Math.abs(forward.x);
  const sash = followThrough(kit.skeleton, kit.clip, SASH)(kit.t, pose.frame);
  object.add(new Tube(sash, t => flat(5.5 + 2 * t, 2.2)), VOLUMES.accent);

  const braid = followThrough(kit.skeleton, kit.clip, BRAID)(kit.t, pose.frame);
  const rope = new Tube(braid, t => 4.6 - 1.8 * t);
  object.add(rope, VOLUMES.wood);
  const tip = braid[braid.length - 1];
  object.add(Round.ellipsoid(partFrame(tip, norm3(vec3(tip.x - braid[braid.length - 2].x, tip.y - braid[braid.length - 2].y, tip.z - braid[braid.length - 2].z))), 2.4, 2, 2), VOLUMES.accent, { on: rope });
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
  clips: {
    walk: walk(),
  },
});
