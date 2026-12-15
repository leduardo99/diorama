/**
 * Lighting a game's sprites with the maps of atlas contract 3 (EXP-01, D-28, D-41). The loader gives a sheet's normal map to its texture as the data source and its
 * emissive map as a texture of its own (`<key>:emissive`); these helpers use them:
 *
 * - `enableSheetLighting(scene)` turns the scene's lights on, with an ambient color for what no light reaches;
 * - `litSprite(scene, x, y, key, frame)` is an image that takes the scene's lights, and only when its sheet has a normal map (lighting breaks batching, so a sprite that
 *   cannot be shaded is not drawn the slow way): any other sprite is drawn `flatLit`;
 * - `flatLit(sprite, scene)` puts a sprite with no normal map (a flat cutout piece, D-41) in the scene's ambient light: it is multiplied by the ambient color, so it sits in a
 *   dark scene next to the shaded ones, and the lights do not move its pixels;
 * - `emissiveOverlay(sprite)` draws the sheet's emissive map over a sprite, unlit and additive, following its frame: Phaser 4 has no emissive channel, so what glows is a
 *   second image that no light can darken.
 *
 * The normal map is read as `y-up` (the convention the exporter writes): the sphere test of tests/phaser/lit.test.ts lights a ball from eight sides and proves it.
 */

import Phaser from 'phaser';
import { emissiveKeyOf } from './loader.js';

/** The Phaser game objects with a frame and a transform that an overlay can follow. */
type Sprite = Phaser.GameObjects.Image | Phaser.GameObjects.Sprite;

/** What `enableSheetLighting` sets. */
export interface SheetLighting {
  /** The color of what no light reaches (an integer RGB, `0x303040`). Default Phaser's own, a dark gray. */
  ambient?: number;
}

/** Turns the scene's lights on (WebGL; the canvas renderer draws every sprite unlit) and returns them, to add lights to. */
export function enableSheetLighting(scene: Phaser.Scene, options: SheetLighting = {}): Phaser.GameObjects.LightsManager {
  scene.lights.enable();
  if (options.ambient !== undefined) scene.lights.setAmbientColor(options.ambient);
  return scene.lights;
}

/** Whether a texture has a normal map: the loader attaches one as the texture's data source. */
export const hasNormalMap = (texture: Phaser.Textures.Texture): boolean => texture.dataSource.length > 0;

/** The scene's ambient color as an integer RGB. */
function ambientOf(scene: Phaser.Scene): number {
  const { r, g, b } = scene.lights.ambientColor;
  return Phaser.Display.Color.GetColor(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255));
}

/**
 * A sprite with no normal map in the scene's ambient light (D-41): its color is multiplied by the ambient color, within rounding, and no light moves it. Call it again after the
 * ambient color changes. Returns the sprite.
 */
export function flatLit<T extends Sprite>(sprite: T, scene: Phaser.Scene = sprite.scene): T {
  sprite.setLighting(false);
  sprite.setTint(ambientOf(scene));
  return sprite;
}

/**
 * An image of a sheet's frame that the scene's lights shade: `setLighting(true)` when the sheet has a normal map, `flatLit` when it has none. The frame is the atlas's name for
 * the cell (`frame_0`, `S_3`), which carries the sheet's pivot as its origin.
 */
export function litSprite(scene: Phaser.Scene, x: number, y: number, key: string, frame?: string | number): Phaser.GameObjects.Image {
  const image = scene.add.image(x, y, key, frame);
  return hasNormalMap(image.texture) ? image.setLighting(true) : flatLit(image, scene);
}

/**
 * The glow of a sprite: an image of the sheet's emissive map at the sprite's frame, drawn additively and never lit, so what the sheet says glows stays as bright as it was
 * drawn whatever the lights do. It follows the sprite (position, origin, scale, rotation, flip, alpha, depth, visibility, sheet and frame, just before each render) and goes
 * when the sprite does.
 *
 * A character changes sheet with every clip, and a frame name such as `E_3` exists in every sheet, so the overlay reads the sprite's texture each time: when the sheet or the
 * frame changed it takes the new sheet's emissive map and the frame together, and when the new sheet has no emissive map it is hidden. For the same reason it is made for
 * every sprite, also one whose sheet has no emissive map (it is hidden, and shows when the sprite gets a sheet that has one): a sprite that later changes sheet cannot be
 * given an overlay afterwards without the caller knowing which clip has a glow.
 */
export function emissiveOverlay(sprite: Sprite): Phaser.GameObjects.Image {
  const scene = sprite.scene;
  const first = emissiveKeyOf(sprite.texture.key);
  const overlay = scene.add.image(sprite.x, sprite.y, scene.textures.exists(first) ? first : '__DEFAULT', scene.textures.exists(first) ? sprite.frame.name : undefined).setBlendMode(Phaser.BlendModes.ADD).setLighting(false);
  const follow = () => {
    if (!sprite.active) return;
    const key = emissiveKeyOf(sprite.texture.key);
    const glows = scene.textures.exists(key) && scene.textures.get(key).has(String(sprite.frame.name));
    if (glows && (overlay.texture.key !== key || overlay.frame.name !== sprite.frame.name)) overlay.setTexture(key, sprite.frame.name);
    overlay
      .setPosition(sprite.x, sprite.y)
      .setOrigin(sprite.originX, sprite.originY)
      .setScale(sprite.scaleX, sprite.scaleY)
      .setRotation(sprite.rotation)
      .setFlip(sprite.flipX, sprite.flipY)
      .setAlpha(sprite.alpha)
      .setDepth(sprite.depth)
      .setScrollFactor(sprite.scrollFactorX, sprite.scrollFactorY)
      .setVisible(glows && sprite.visible);
  };
  follow();
  scene.sys.events.on(Phaser.Scenes.Events.PRE_RENDER, follow);
  const done = () => {
    scene.sys.events.off(Phaser.Scenes.Events.PRE_RENDER, follow);
    scene.sys.events.off(Phaser.Scenes.Events.SHUTDOWN, done);
    overlay.destroy();
  };
  sprite.once(Phaser.GameObjects.Events.DESTROY, done);
  scene.sys.events.once(Phaser.Scenes.Events.SHUTDOWN, done);
  return overlay;
}
