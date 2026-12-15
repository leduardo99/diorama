/**
 * The bench's lit scene (`?scene=lit`, EXP-01, D-30): a ball and a lamp exported with maps (atlas contract 3), a light that circles the ball and a static warm light near
 * the lamp. The ball is shaded by its normal map under the circling light, the lamp's post is lit by both, and the lamp's bulb glows through `emissiveOverlay`, unlit, so it
 * stays as bright as it was drawn whatever the lights do. This is the base of the night scene with a moving light (D-29, D-40): the sphere test of tests/phaser/lit.test.ts
 * drives this scene, light by light.
 *
 * It reads the exports of the lit fixture (`tests/fixtures/lit`, `npm run export -- tests/fixtures/lit`), served at `/tests/fixtures/lit/assets/` by the repository's dev
 * server. Space stops and starts the circling light; `?angle=<degrees>` holds it at an angle (0 is right, 90 is up, on the screen); `?clock=manual` is main.ts's, for a test.
 */

import Phaser from 'phaser';
import { emissiveKeyOf, emissiveOverlay, enableSheetLighting, litSprite, loadSheets } from '../src/index.js';
import { SIZE } from './bench.js';

/** Where the exports of the lit fixture are served from, relative to the page's origin. */
export const LIT_ASSETS = '/tests/fixtures/lit/assets/';

/** What the scene is made of, in canvas px: where the ball and the lamp stand, how large they are drawn, and the light that circles. */
export const LIT = {
  /** The ball's visual center. */
  ball: { x: 470, y: 380 },
  /** The lamp's pivot, on the floor. */
  lamp: { x: 930, y: 560 },
  /** Both are drawn at this many canvas px per exported px, so the ball is about 330 px wide. */
  scale: 3,
  /** How far from the ball's center the light circles, and how high above the picture it is. */
  orbit: 230,
  height: 130,
  /** The circling light: reach in px, color and intensity. */
  light: { radius: 900, color: 0xffffff, intensity: 1.15 },
  /** The ambient color, what no light reaches. */
  ambient: 0x2c2a38,
  /** The speed of the circling light, degrees a second. */
  speed: 50,
} as const;

export interface LitOptions {
  /** Where the lit fixture's exports are served, ending in `/`. Default `LIT_ASSETS`. */
  assets?: string;
  /** A light held at this angle (degrees, 0 is right and 90 is up on the screen) instead of circling. */
  angle?: number;
  /** The longest side of a texture, to force the sheets into bands in a test. Default the renderer's. */
  maxTextureSize?: number;
}

/** The middle of the pixels a frame draws (alpha above 0), in the frame's own px from its top left: where the ball's center is in its cell. */
function drawnCenter(frame: Phaser.Textures.Frame): { x: number; y: number } {
  const canvas = document.createElement('canvas');
  canvas.width = frame.cutWidth;
  canvas.height = frame.cutHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(frame.source.image as CanvasImageSource, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, frame.cutWidth, frame.cutHeight);
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  let [minX, minY, maxX, maxY] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0 ? { x: width / 2, y: height / 2 } : { x: (minX + maxX + 1) / 2, y: (minY + maxY + 1) / 2 };
}

export class LitScene extends Phaser.Scene {
  ball!: Phaser.GameObjects.Image;
  lamp!: Phaser.GameObjects.Image;
  /** The lamp's bulb, drawn unlit over the lamp. */
  glow: Phaser.GameObjects.Image | null = null;
  /** The light that circles the ball, and the one that stays by the lamp. */
  orbit!: Phaser.GameObjects.Light;
  lampLight!: Phaser.GameObjects.Light;
  /** The circling light's angle, degrees: 0 is right, 90 is up on the screen. */
  angle = 0;
  /** Whether the light keeps circling. */
  circling = true;
  /** The ball's center on the canvas: what the light circles. */
  center: { x: number; y: number } = { ...LIT.ball };

  constructor(readonly options: LitOptions = {}) {
    super('lit');
    if (options.angle !== undefined) {
      this.angle = options.angle;
      this.circling = false;
    }
  }

  preload() {
    loadSheets(this, ['props/sphere', 'props/lamp'], { assets: this.options.assets ?? LIT_ASSETS, ...(this.options.maxTextureSize ? { maxTextureSize: this.options.maxTextureSize } : {}) });
  }

  create() {
    enableSheetLighting(this, { ambient: LIT.ambient });
    // The ball is placed by the middle of what it draws, not by its pivot, so the light circles the ball whatever the picture's margins are.
    this.ball = litSprite(this, 0, 0, 'props/sphere', 'frame_0').setScale(LIT.scale);
    const at = drawnCenter(this.ball.frame);
    this.ball.setPosition(LIT.ball.x + (this.ball.originX * this.ball.frame.cutWidth - at.x) * LIT.scale, LIT.ball.y + (this.ball.originY * this.ball.frame.cutHeight - at.y) * LIT.scale);
    this.center = { ...LIT.ball };
    this.lamp = litSprite(this, LIT.lamp.x, LIT.lamp.y, 'props/lamp', 'frame_0').setScale(LIT.scale);
    this.glow = emissiveOverlay(this.lamp);

    this.orbit = this.lights.addLight(0, 0, LIT.light.radius, LIT.light.color, LIT.light.intensity, LIT.height);
    // The lamp's own light, warm, at its bulb: the middle of what the emissive map draws, in canvas px.
    const emissive = this.textures.get(emissiveKeyOf('props/lamp')).get('frame_0');
    const glowAt = drawnCenter(emissive);
    const bulb = { x: this.lamp.x + (glowAt.x - this.lamp.originX * emissive.cutWidth) * LIT.scale, y: this.lamp.y + (glowAt.y - this.lamp.originY * emissive.cutHeight) * LIT.scale };
    this.lampLight = this.lights.addLight(bulb.x, bulb.y, 330, 0xffc857, 1.1, 70);
    this.placeLight();

    this.input.keyboard?.on('keydown-SPACE', () => {
      this.circling = !this.circling;
    });
  }

  /** Holds the circling light at an angle (degrees, 0 is right, 90 is up on the screen): the circling stops. */
  setAngle(degrees: number) {
    this.angle = degrees;
    this.circling = false;
    this.placeLight();
  }

  update(_time: number, delta: number) {
    if (!this.orbit) return;
    if (this.circling) this.angle = (this.angle + (LIT.speed * delta) / 1000) % 360;
    this.placeLight();
  }

  /** Puts the circling light where its angle says: `LIT.orbit` px from the ball's center. */
  private placeLight() {
    const radians = Phaser.Math.DegToRad(this.angle);
    this.orbit.setPosition(this.center.x + Math.cos(radians) * LIT.orbit, this.center.y - Math.sin(radians) * LIT.orbit);
  }
}

/** The game the bench opens for the lit scene, the size of the other scene's canvas. */
export const LIT_CANVAS = SIZE;
