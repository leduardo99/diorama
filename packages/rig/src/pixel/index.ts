/**
 * @diorama/rig - Pixel characters (PIX-04)
 *
 * The generic rig drawn as pixel art with no browser: `definePixelCharacter` solves the pose as a volume character does, puts the
 * joints on whole pixels, and moves the sprite drawn for the nearest angle of each part to its joint. See `character.ts`.
 */

export { definePixelCharacter, type PixelCharacterClip, type PixelCharacterInput, type PixelPartUse } from './character.js';
export { angleCount, boneAngle, nearestAngle, nearestDrawn, placePart, spriteBuffer, validatePart, type AngleStep, type PartBone, type PartSprite, type PixelPart } from './parts.js';
export { jointLinks, jointsOnScreen, placeJoints, projectJoints, type JointLink, type PixelPoint } from './projection.js';
export { MANNEQUIN_32_ROLES, mannequin32, type MannequinRoles } from './templates/32/index.js';
