/**
 * @diorama/rig - Pixel characters (PIX-04, D-15, D-18, D-19)
 *
 * `definePixelCharacter` turns the generic rig into pixel frames with no browser. For each cell of a clip, `solvePose` computes the
 * pose exactly as a volume character does; every joint is projected through the camera and put on a whole pixel (root rounded once,
 * every joint relative to its parent); the screen angle of each part's bone picks the sprite drawn for the nearest angle; the sprites
 * are only translated to their joints, in the camera's depth order; and the lock's outline pass runs once on the composed cell.
 * Nothing is rotated, resampled, or drawn big and shrunk (D-15).
 *
 * It returns a pixel asset, so the pixel backend renders it like any other sheet: the strip is the clip's frames, the facings are rows.
 */

import { DIRECTION_NAMES, Camera, Frame3, facingYaw, vec3, type CameraOptions } from '@diorama/volume';
import { definePixelAsset, type PixelAsset, type PixelClipEvent, type StyleSource } from '@diorama/pixel';
import { solvePose } from '../pose.js';
import type { Clip } from '../clips.js';
import type { SkeletonSpec } from '../skeleton.js';
import { boneAngle, nearestAngle, nearestDrawn, placePart, validatePart, type PartBone, type PartSprite, type PixelPart } from './parts.js';
import { jointLinks, projectJoints, placeJoints } from './projection.js';

/** A part of the character on its bone, and what it is in each facing: a drawn part, or `'absent'` for a part that is hidden there. */
export interface PixelPartUse {
  /** A name for the part that is unique in the character: what an error says. */
  id: string;
  /** The bone the part follows. */
  bone: PartBone;
  /** The part for each facing name (`S`, `W`, `N`, `E` for four facings). A facing the part is not seen in says `'absent'`; leaving it out is an Error. */
  views: Readonly<Record<string, PixelPart | 'absent'>>;
}

/** A clip of a pixel character: the rig's clip, sampled in whole frames. */
export interface PixelCharacterClip {
  /** The rig clip that decides the pose; it is sampled at `t = frame / frames`. */
  clip: Clip;
  /** How many frames the clip draws, a whole number from 1: a few key poses, not one for every tick (D-19). */
  frames: number;
  /** How many ticks each frame stays, one whole number from 1 for each frame: the same index written again in the atlas. */
  holds?: readonly number[];
  /** Frames per second; defaults to the sheet's. */
  fps?: number;
  /** Named moments of the clip on its frames. */
  events?: readonly PixelClipEvent[];
}

/** What `definePixelCharacter` takes. */
export interface PixelCharacterInput<L extends StyleSource> {
  /** The project's style lock: the JSON imported from `style.lock.json`. */
  lock: L;
  /** The sheet's identifier and name; default the sheet's file name. */
  id?: string;
  name?: string;
  /** The generic rig's skeleton: the pose is solved on it, untouched. */
  skeleton: SkeletonSpec;
  /** The parts of the character, each on a bone. */
  parts: readonly PixelPartUse[];
  /** The clips of the sheet, by name: the strip is their frames in this order. */
  clips: Readonly<Record<string, PixelCharacterClip>>;
  /** How many facings go down the sheet as rows: 1 (S), 4 (S W N E) or 8; default 1. */
  facings?: 1 | 4 | 8;
  /** The width and height of one cell in pixels. */
  width: number;
  height: number;
  /** The pixel where the character meets the ground: the world origin is put here. */
  pivot: { x: number; y: number };
  /** The camera of the project: `tilt` defaults to 45, the angle of the pixel presets. The camera's origin and scale are set by the cell. */
  camera?: Pick<CameraOptions, 'tilt' | 'heightBoost'>;
}

/** The names of the facings of a sheet with `count` rows. */
function facingNames(count: number): readonly string[] {
  const names = DIRECTION_NAMES[count];
  if (!names) throw new Error(`pixel character: facings is 1, 4 or 8, got ${String(count)}`);
  return names;
}

/** Checks everything a definition can be checked for before a cell is drawn; an Error names the part, the clip or the facing. */
function validate<L extends StyleSource>(input: PixelCharacterInput<L>, names: readonly string[]): void {
  const joints = new Set(jointLinks(input.skeleton).map((link) => link.name));
  const tokens = input.lock.palette.tokens;
  const seen = new Set<string>();
  if (!Array.isArray(input.parts) || input.parts.length === 0) throw new Error('pixel character: parts is a list of the parts of the character, each on a bone');
  for (const use of input.parts) {
    if (typeof use.id !== 'string' || use.id === '') throw new Error('pixel character: every part has an id');
    if (seen.has(use.id)) throw new Error(`pixel character: part "${use.id}" is listed twice: a part id is unique`);
    seen.add(use.id);
    for (const joint of [use.bone?.from, use.bone?.to]) {
      if (!joints.has(joint)) throw new Error(`pixel character: part "${use.id}" is on the joint "${joint}", and the skeleton "${input.skeleton.name}" has the joints ${[...joints].join(', ')}`);
    }
    for (const facing of Object.keys(use.views ?? {})) {
      if (!names.includes(facing)) throw new Error(`pixel character: part "${use.id}" has a view for "${facing}", and the facings of the sheet are ${names.join(', ')}`);
    }
    for (const facing of names) {
      const view = use.views?.[facing];
      if (view === undefined) throw new Error(`pixel character: part "${use.id}" has no sprite for the facing ${facing}: draw it, or declare the part absent there with views: { ${facing}: 'absent' }`);
      if (view === 'absent') continue;
      validatePart(view, `${use.id} (${facing})`);
      for (const [index, sprite] of Object.entries<PartSprite>(view.sprites)) {
        for (const token of new Set(Object.values<string>(sprite.legend))) {
          if (!Object.hasOwn(tokens as object, token)) throw new Error(`pixel character: part "${use.id}" (${facing}) angle ${index} uses the token "${token}", and the style lock has no such token`);
        }
      }
    }
  }
  for (const facing of names) {
    if (input.parts.every((use) => use.views[facing] === 'absent')) throw new Error(`pixel character: no part is drawn in the facing ${facing}: a facing needs a sprite`);
  }
  const entries = Object.entries(input.clips ?? {});
  if (entries.length === 0) throw new Error('pixel character: clips names at least one clip, for example clips: { idle: { clip, frames: 2 } }');
  for (const [name, spec] of entries) {
    if (!Number.isInteger(spec.frames) || spec.frames < 1) throw new Error(`pixel character: clip "${name}" has ${String(spec.frames)} frames: a clip draws a whole number of frames from 1`);
    if (!spec.clip || typeof spec.clip.drive !== 'function') throw new Error(`pixel character: clip "${name}" is a clip of the rig (idle(skeleton), defineClip({ ... })) with a drive`);
  }
}

/** Declares a pixel character: the skeleton, the parts on its bones, and the clips, drawn per cell with no browser (D-15). */
export function definePixelCharacter<const L extends StyleSource>(input: PixelCharacterInput<L>): PixelAsset {
  const count = input.facings ?? 1;
  const names = facingNames(count);
  validate(input, names);
  const links = jointLinks(input.skeleton);
  const camera = new Camera({ tilt: 45, ...input.camera });
  const at = camera.at({ x: input.pivot.x, y: input.pivot.y });
  const clips = Object.fromEntries(
    Object.entries(input.clips).map(([name, spec]) => [name, { frames: spec.frames, loop: spec.clip.loop, ...(spec.holds ? { holds: spec.holds } : {}), ...(spec.fps !== undefined ? { fps: spec.fps } : {}), ...(spec.events ? { events: spec.events } : {}) }]),
  );

  return definePixelAsset({
    lock: input.lock,
    ...(input.id !== undefined ? { id: input.id } : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    width: input.width,
    height: input.height,
    pivot: input.pivot,
    directions: count,
    clips,
    data: { character: { skeleton: input.skeleton.name, facings: [...names], parts: input.parts.map((use) => use.id) } },
    render(ctx) {
      const clip = ctx.clip!;
      const frame = Frame3.facing(vec3(0, 0, 0), facingYaw(ctx.direction, ctx.directionCount));
      const pose = solvePose(input.skeleton, frame, input.clips[clip.name].clip.drive(clip.t));
      const floats = projectJoints(pose.joints, at);
      const joints = placeJoints(floats, links);
      const facing = names[ctx.direction];
      const order = input.parts
        .map((use, listed) => ({ use, listed, view: use.views[facing] }))
        .filter((entry): entry is typeof entry & { view: PixelPart } => entry.view !== 'absent')
        .map((entry) => {
          const a = pose.joints[entry.use.bone.from];
          const b = pose.joints[entry.use.bone.to];
          return { ...entry, depth: at.depth(vec3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)) };
        })
        .sort((p, q) => p.depth - q.depth || p.listed - q.listed);
      for (const { use, view } of order) {
        const { from, to, at: anchored = 'from' } = use.bone;
        const index = nearestDrawn(view, nearestAngle(boneAngle(floats[from], floats[to]), view.step), use.id);
        placePart(ctx.buffer, ctx.palette, view, index, joints[anchored === 'from' ? from : to], use.id);
      }
      ctx.outline();
    },
  });
}
