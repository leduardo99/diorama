/**
 * figure: the character, declared once. Each of its sheets (`sheets/characters/figure/<clip>.ts`) is a single
 * line, `export default character.sheet('<key>')`, and every exported sheet carries this manifest
 * (clip kinds, events, sockets, controls) for games and the viewer's playground.
 *
 * mannequinSkin only blocks out proportions and motion. Replace it with the project's own skin
 * (see the diorama-rig skill) before this ships. Add sockets (hand, weapon tip, mouth) for effects.
 */

import { alpha } from '@core/draw';
import { defineCharacter, humanoid, idle, mannequinSkin } from '@core/rig';
import { CAMERA, PALETTES, VOLUMES } from '../../theme';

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
