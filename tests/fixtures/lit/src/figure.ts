/**
 * A character for the lit fixture: the engine's mannequin in clay, four facings, two frames of idle. The skin is a block-out on purpose: the sheet exists to prove that
 * a character made with `defineCharacter` exports a real normal map by its helper alone (nothing in this file draws with a stage).
 */

import { defineCharacter, humanoid, idle, mannequinSkin } from '@diorama/rig';
import { CAMERA, VOLUMES } from './theme';

const skeleton = humanoid();

export const character = defineCharacter({
  name: 'figure',
  skeleton,
  skin: mannequinSkin(VOLUMES.clay),
  camera: CAMERA,
  width: 64,
  height: 80,
  frames: 2,
  directions: 4,
  pivot: { x: 32, y: 68 },
  clips: { idle: idle(skeleton) },
});
