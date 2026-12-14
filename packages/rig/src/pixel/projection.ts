/**
 * @diorama/rig - Joints on the pixel grid (PIX-04, D-15, Pitfall 9)
 *
 * The pose of the generic rig is in three dimensions; a pixel character needs each joint on a whole pixel. Rounding every joint on
 * its own makes a limb flicker: one end crosses a pixel border a frame before the other and the limb gains or loses a pixel. So the
 * root is rounded once, and every other joint is its parent's whole position plus the rounded difference of the two projected floats.
 * A limb that only moves as a whole then keeps the same whole-pixel offsets from frame to frame.
 */

import type { Camera, Vec3 } from '@diorama/volume';
import type { Pose } from '../pose.js';
import type { SkeletonSpec } from '../skeleton.js';

/** A position on the pixel grid, in whole pixels from the cell's top left corner. */
export interface PixelPoint {
  x: number;
  y: number;
}

/** A joint and the joint it hangs from; `null` for the root. */
export interface JointLink {
  name: string;
  parent: string | null;
}

/**
 * The joints of a skeleton, parents before children: the trunk from its first joint, each leg from the trunk joint it hangs from
 * (`hip`, `knee`, `ankle`, `foot`), each arm (`shoulder`, `elbow`, `hand`) and each tail (`<tail>.0`, `<tail>.1`, ...). These are
 * the names `solvePose` writes into `Pose.joints`.
 */
export function jointLinks(skeleton: SkeletonSpec): JointLink[] {
  const links: JointLink[] = skeleton.trunk.map((joint, i) => ({ name: joint.name, parent: i === 0 ? null : skeleton.trunk[i - 1].name }));
  for (const leg of skeleton.legs) {
    links.push({ name: `${leg.name}.hip`, parent: leg.hip });
    for (const [joint, parent] of [['knee', 'hip'], ['ankle', 'knee'], ['foot', 'ankle']] as const) links.push({ name: `${leg.name}.${joint}`, parent: `${leg.name}.${parent}` });
  }
  for (const arm of skeleton.arms ?? []) {
    links.push({ name: `${arm.name}.shoulder`, parent: arm.shoulder });
    for (const [joint, parent] of [['elbow', 'shoulder'], ['hand', 'elbow']] as const) links.push({ name: `${arm.name}.${joint}`, parent: `${arm.name}.${parent}` });
  }
  for (const tail of skeleton.tails ?? []) {
    for (let i = 0; i <= tail.segments; i++) links.push({ name: `${tail.name}.${i}`, parent: i === 0 ? tail.root : `${tail.name}.${i - 1}` });
  }
  return links;
}

/** Rounds to a whole number, half up, and never to negative zero. */
const whole = (value: number): number => Math.round(value) || 0;

/**
 * Puts projected joints on whole pixels: the first link is the root and is rounded once; every other joint sits at its parent's whole
 * position plus the rounded difference of the two projected points. An Error names a joint that comes before its parent (or hangs from
 * a joint that is not in the list), a joint with no projected point, and a point that is not a finite number (T-02-42).
 */
export function placeJoints(points: Readonly<Record<string, PixelPoint>>, links: readonly JointLink[]): Record<string, PixelPoint> {
  const placed: Record<string, PixelPoint> = {};
  for (const { name, parent } of links) {
    const at = points[name];
    if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) throw new Error(`pixel character: joint "${name}" has no finite position on the screen`);
    if (parent === null) {
      placed[name] = { x: whole(at.x), y: whole(at.y) };
      continue;
    }
    const base = placed[parent];
    if (!base) throw new Error(`pixel character: joint "${name}" comes before its parent "${parent}": list the parents first`);
    const from = points[parent];
    placed[name] = { x: base.x + whole(at.x - from.x), y: base.y + whole(at.y - from.y) };
  }
  return placed;
}

/** Where a pose's joints are on the screen as floats, through the project's camera. */
export function projectJoints(joints: Readonly<Record<string, Vec3>>, camera: Camera): Record<string, PixelPoint> {
  const points: Record<string, PixelPoint> = {};
  for (const [name, at] of Object.entries(joints)) points[name] = camera.project(at);
  return points;
}

/**
 * The joints of a pose on whole pixels (root rounded once, every other joint relative to its parent). `camera` carries the cell's
 * origin, the pixel where the character's feet meet the ground, so the result is in the cell's own coordinates.
 */
export function jointsOnScreen(pose: Pose, skeleton: SkeletonSpec, camera: Camera): Record<string, PixelPoint> {
  return placeJoints(projectJoints(pose.joints, camera), jointLinks(skeleton));
}
