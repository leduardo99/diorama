/**
 * figure: the character, declared once. Each of its sheets (`sheets/characters/figure/<clip>.ts`) is a single
 * line, `export default character.sheet('<key>')`, and every exported sheet carries this manifest
 * (clip kinds, events, sockets, controls) for games and the viewer's playground.
 *
 * The fixtures keep the engine's mannequin block-out as the skin on purpose: the figure exists to put the skeleton,
 * the idle clip and the 8 facings through the image gate, not to look like anything.
 */

import { alpha } from '@diorama/draw';
import { defineCharacter, humanoid, idle, mannequinSkin } from '@diorama/rig';
import { CAMERA, PALETTES, VOLUMES } from '../theme';

const skeleton = humanoid();

export const character = defineCharacter({
  name: 'figure',
  skeleton,
  skin: mannequinSkin(VOLUMES.cloth),
  camera: CAMERA,
  width: 96,
  height: 112,
  frames: 8,
  directions: 8,
  pivot: { x: 48, y: 96 },
  shadow: alpha(PALETTES.ink, 0.35),
  clips: {
    idle: idle(skeleton),
  },
});
