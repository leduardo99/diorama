/**
 * The fixtures' space: one grid cell and one character height, so the floor tile and the figure agree on a scale.
 * No preset is named: the engine's default profile is enough to exercise the grid.
 */

import { defineSpace } from '@diorama/volume';
import { CAMERA } from './theme';

/** Height of the standing figure in world units. */
export const CHARACTER_HEIGHT = 80;

export const SPACE = defineSpace({ camera: CAMERA, character: CHARACTER_HEIGHT });
