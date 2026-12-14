/**
 * @diorama/rig - The 32 px mannequin (PIX-04, D-18)
 *
 * Neutral parts for a humanoid skeleton seen from the front (facing S), drawn for a character 32 px tall (the `pixel-32` preset, the
 * camera at 45 degrees). Each part is an ASCII matrix and a legend of tokens, drawn by hand with the light at the upper left (the
 * lock's `nw`): the lightest value sits one pixel in from the left edge, the right and the underside are the darkest, and every form has three
 * values or more. The outermost column on the lit side is never the top step of its ramp: a selective outline lays a lighter step on the lit
 * edge, and a fill already at the top of its ramp would get the outline's own color there instead, a dark line where the light is.
 *
 * The parts use three roles, each a ramp of the lock that the project names: `skin`, `cloth` and `trim`, with steps 0 (darkest) to 3.
 * Step 0 of `trim` is never used, so the outline token of a `neutral` ramp stays the outline's alone. The tokens are looked up when a
 * character is defined, so a lock without them is refused with the part and the token named.
 */

import type { PartSprite, PixelPart } from '../../parts.js';
import type { PixelPartUse } from '../../character.js';

/** The ramps of the lock that stand for the three roles of the mannequin. */
export interface MannequinRoles {
  /** The ramp of the skin: steps 0 to 3. */
  skin: string;
  /** The ramp of the clothes: steps 0 to 3. */
  cloth: string;
  /** The ramp of hair, belt and boots: steps 1 to 4 (step 0 is left to the outline). */
  trim: string;
}

/** The roles of the `pixel-32` preset: its skin ramp, its blue ramp for clothes and its neutral ramp for the trim. */
export const MANNEQUIN_32_ROLES: MannequinRoles = { skin: 'skin', cloth: 'blue', trim: 'neutral' };

/** The legend of the mannequin's matrices: one character for each value of each role. */
function legendOf(roles: MannequinRoles): Record<string, string> {
  return {
    s: `${roles.skin}.3`, k: `${roles.skin}.2`, K: `${roles.skin}.1`, x: `${roles.skin}.0`,
    c: `${roles.cloth}.3`, m: `${roles.cloth}.2`, d: `${roles.cloth}.1`, D: `${roles.cloth}.0`,
    t: `${roles.trim}.4`, u: `${roles.trim}.3`, v: `${roles.trim}.2`, w: `${roles.trim}.1`,
  };
}

/** Straight down on the screen, and straight up: the angles of the limbs and of the trunk at rest, for the 8 angles of step 45. */
const DOWN = 2;
const UP = 6;

const HEAD = [
  '..ttuuv..',
  '.ttuuuuv.',
  'ttuuuuuuv',
  'tssskkkKv',
  'tswskswKv',
  '.kssskkK.',
  '.kskkkkK.',
  '..kkkKK..',
];

const CHEST = [
  '.mmmkmmd.',
  'mcmkkkmdd',
  'mccmmmmmd',
  'mcmmmmmdd',
  'mcmmmmmdd',
  'mmmmmmddd',
  'mmmmmmddd',
];

const PELVIS = [
  'mmmmmmddd',
  'tuuuuuvvw',
  'mmmmmddDD',
  'mmmmmddDD',
];

const UPPER_ARM = [
  'mcd',
  'mcd',
  'mcd',
  'mcd',
  'mcd',
  'ksK',
  'ksK',
  'ksK',
];

const FOREARM = ['ksK', 'ksK', 'ksK', 'ksK', 'ksK', 'ksK'];

const HAND = ['ksK', 'ksK', '.kK'];

const THIGH = ['mdD', 'mdD', 'mdD', 'mdD', 'mdD', 'mdD', 'mdD', 'mdD', 'mdD'];

const SHIN = ['mdD', 'mdD', 'mdD', 'mdD'];

const FOOT = ['uvw', 'uvw', 'vww'];

/** A part drawn for one angle: the rows and where on them the joint is. */
function part(slot: string, angle: number, rows: readonly string[], legend: Record<string, string>, anchor: { x: number; y: number }, mirrorOk = true): PixelPart {
  const sprite: PartSprite = { rows, legend, anchor };
  return { slot, step: 45, sprites: { [angle]: sprite }, mirrorOk };
}

/**
 * The parts of the 32 px mannequin on the joints of `humanoid()`, seen from the front (facing S). The head, trunk, arms and legs are
 * separate parts, so a gear piece can replace one of them; the right arm and leg are on the left of the screen. The result is the
 * `parts` of `definePixelCharacter`, for a skeleton scaled so its feet are 32 px from the top of its head (`humanoid(0.47)` with a
 * camera at 45 degrees).
 */
export function mannequin32(roles: MannequinRoles = MANNEQUIN_32_ROLES): PixelPartUse[] {
  const legend = legendOf(roles);
  const use = (id: string, from: string, to: string, p: PixelPart, at?: 'from' | 'to'): PixelPartUse => ({ id, bone: { from, to, ...(at ? { at } : {}) }, views: { S: p } });
  // The arm on the left of the screen hangs from the joint at its right edge, the one on the right one pixel past its left edge: the arms stay outside the 9 px trunk.
  const arm = (side: 'armR' | 'armL'): PixelPartUse[] => {
    const x = side === 'armR' ? 3 : -1;
    return [
      use(`${side}.upper`, `${side}.shoulder`, `${side}.elbow`, part('upperArm', DOWN, UPPER_ARM, legend, { x, y: 2 }), 'from'),
      use(`${side}.fore`, `${side}.elbow`, `${side}.hand`, part('forearm', DOWN, FOREARM, legend, { x, y: 0 }), 'from'),
      use(`${side}.hand`, `${side}.elbow`, `${side}.hand`, part('hand', DOWN, HAND, legend, { x, y: 0 }), 'to'),
    ];
  };
  // The legs stand 3 px apart under the trunk, so the outline leaves a pixel of air between them.
  const leg = (side: 'legR' | 'legL'): PixelPartUse[] => {
    const x = side === 'legR' ? 2 : 0;
    return [
      use(`${side}.thigh`, `${side}.hip`, `${side}.knee`, part('thigh', DOWN, THIGH, legend, { x, y: 0 }), 'from'),
      use(`${side}.shin`, `${side}.knee`, `${side}.ankle`, part('shin', DOWN, SHIN, legend, { x, y: 0 }), 'from'),
      use(`${side}.foot`, `${side}.knee`, `${side}.ankle`, part('foot', DOWN, FOOT, legend, { x, y: 2 }), 'to'),
    ];
  };
  return [
    ...leg('legR'),
    ...leg('legL'),
    use('pelvis', 'pelvis', 'chest', part('pelvis', UP, PELVIS, legend, { x: 4, y: 3 })),
    ...arm('armR'),
    ...arm('armL'),
    use('chest', 'chest', 'neck', part('chest', UP, CHEST, legend, { x: 4, y: 1 })),
    use('head', 'neck', 'head', part('head', UP, HEAD, legend, { x: 4, y: 7 })),
  ];
}
