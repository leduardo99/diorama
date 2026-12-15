/**
 * A character for the lit fixture: the engine's mannequin in clay, four facings, two frames of idle. The skin is a block-out on purpose: the sheet exists to prove that
 * a character made with `defineCharacter` exports a real normal map by its helper alone (nothing in this file draws with a stage).
 */

import { defineCharacter, defineClip, humanoid, idle, mannequinSkin } from '@diorama/rig';
import { CAMERA, VOLUMES } from './theme';

const skeleton = humanoid();
const base = idle(skeleton);

/**
 * Both arms bent: the right hand out in front and low with the elbow turned up and back, the left hand brought in towards the chest with the elbow out. The tube of
 * a bent arm must have outward normals in every facing, whichever arm it is and whichever way its bend runs (a tube built along a bend once voted its whole
 * surface inside out from one point on the inside of its elbow).
 */
const bend = defineClip({
  name: 'bend',
  seconds: 1,
  loop: true,
  drive(t) {
    const d = base.drive(t);
    const chest = skeleton.trunk.find((j) => j.name === 'chest')!.at;
    const sway = 0.5 * Math.sin(t * Math.PI * 2);
    return {
      ...d,
      arms: {
        armR: { target: [chest[0] + 8.74, chest[1] + 12.6, chest[2] - 7.66 + sway], elbow: [0.8, -0.62, 0.94] },
        armL: { target: [chest[0] + 7.31, chest[1] - 8.23, chest[2] - 3.74 + sway], elbow: [-0.55, 0.58, 0.13] },
      },
    };
  },
});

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
  clips: { idle: base, bend },
});
