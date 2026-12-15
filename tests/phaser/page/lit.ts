/**
 * The page tests/phaser/lit.test.ts drives: WebGL (in software), a transparent canvas, the loop asleep (the test steps it), and the exports of the lit fixture served at /assets-lit/.
 * `?scene=` picks what it draws:
 *
 * - `ball` (default): the bench's own lit scene (packages/phaser/demo/lit.ts), the ball and the lamp under a circling light that the test holds at an angle;
 * - `turntable`: the eight cells of the turntable sheet in a grid, under one light, loaded with a small texture limit (`?max=`) so the sheet is cut in bands;
 * - `filters`: three sheets that say nothing, `nearest` and `linear` about their filter, in a game with `pixelArt` on;
 * - `synth`: textures made here, for the overlay and the flat light, whose pixels the test knows.
 *
 * `window.lit` hands the test what it reads.
 */

import Phaser from 'phaser';
import { emissiveOverlay, enableSheetLighting, litSprite, loadSheets, manualClock, sleepOnStart, withDiorama } from '@diorama/phaser';

/** Where the test serves the exports of the lit fixture (and the two copies of the sphere's atlas that name a filter). */
const ASSETS = '/assets-lit/';
const query = new URLSearchParams(location.search);
const which = query.get('scene') ?? 'ball';
const SIZE = which === 'turntable' ? { width: 768, height: 384 } : which === 'ball' ? { width: 1280, height: 720 } : { width: 320, height: 240 };

export interface LitPage {
  ready: boolean;
  step: (frames?: number) => void;
  pixels: (x: number, y: number, width: number, height: number) => number[];
  /** The ball scene: holds the light at an angle, keeps the lamp and its light out of the picture, and says where the ball is. */
  ball?: { setAngle: (degrees: number) => void; setIntensity: (intensity: number) => void; isolate: () => void; center: { x: number; y: number }; scale: number };
  /** The turntable scene: how its texture is made. */
  turntable?: () => { sources: number; dataSources: number; frames: string[] };
  /** The filter scene: each texture's filter mode, by sheet, for its picture and its normal map. */
  filters?: () => Record<string, { source: number[]; data: number[] }>;
  /** The synthetic scene. */
  synth?: {
    setFrame: (name: string) => void;
    moveLight: (x: number, y: number) => void;
    overlayFrame: () => string | null;
    destroySprite: () => void;
    blocks: { color: Record<string, { x: number; y: number }>; glow: Record<string, { x: number; y: number }>; flat: { x: number; y: number } };
    colors: { emissive: [number, number, number]; flat: [number, number, number]; ambient: [number, number, number] };
    overlayLighting: () => boolean;
    overlayAdditive: () => boolean;
    /** A character changes sheet with each clip: the sprite takes another texture (and frame), and its overlay must follow. */
    setTexture: (key: string, frame: string) => void;
    overlay: () => { key: string; frame: string; visible: boolean };
    /** A second sprite that starts on a sheet with no emissive map, and gets one later. */
    late: { setTexture: (key: string, frame: string) => void; overlay: () => { key: string; frame: string; visible: boolean }; at: { x: number; y: number } };
    /** Where `synth2`'s glow is, in canvas px, per frame (the sprite at 100, 100), and its color. */
    glow2: { blocks: Record<string, { x: number; y: number }>; color: [number, number, number] };
  };
}

declare global {
  interface Window {
    lit?: LitPage;
    FilterMode?: typeof Phaser.Textures.FilterMode;
  }
}

const page: LitPage = {
  ready: false,
  step: () => {},
  pixels: () => [],
};
window.lit = page;

/** What the ball scene is made of, in canvas px: the same numbers as the bench's lit scene (packages/phaser/demo/lit.ts), which a page cannot import from a package's path. */
const LIT = { ball: { x: 470, y: 380 }, scale: 3, orbit: 230, height: 130, light: { radius: 900, intensity: 1.15 }, ambient: 0x2c2a38 } as const;

/** The middle of the pixels a frame draws (alpha above 0), in the frame's own px from its top left. */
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
      [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
    }
  }
  return maxX < 0 ? { x: width / 2, y: height / 2 } : { x: (minX + maxX + 1) / 2, y: (minY + maxY + 1) / 2 };
}

/** The ball under one light held at an angle, as the bench's lit scene lights it (the lamp is left out: the test measures the ball). */
class BallScene extends Phaser.Scene {
  light!: Phaser.GameObjects.Light;

  constructor() {
    super('ball');
  }

  preload() {
    loadSheets(this, 'props/sphere', { assets: ASSETS });
  }

  create() {
    enableSheetLighting(this, { ambient: LIT.ambient });
    const ball = litSprite(this, 0, 0, 'props/sphere', 'frame_0').setScale(LIT.scale);
    const at = drawnCenter(ball.frame);
    ball.setPosition(LIT.ball.x + (ball.originX * ball.frame.cutWidth - at.x) * LIT.scale, LIT.ball.y + (ball.originY * ball.frame.cutHeight - at.y) * LIT.scale);
    this.light = this.lights.addLight(0, 0, LIT.light.radius, 0xffffff, LIT.light.intensity, LIT.height);
    const set = (degrees: number) => {
      const radians = (degrees * Math.PI) / 180;
      this.light.setPosition(LIT.ball.x + Math.cos(radians) * LIT.orbit, LIT.ball.y - Math.sin(radians) * LIT.orbit);
    };
    set(0);
    page.ball = { setAngle: set, setIntensity: (intensity) => void this.light.setIntensity(intensity), isolate: () => {}, center: { ...LIT.ball }, scale: LIT.scale };
    page.ready = true;
  }
}

/** The eight cells of the turntable in a grid (4 facings across, 2 frames down) under one light, each cell a lit sprite. */
class TurntableScene extends Phaser.Scene {
  constructor() {
    super('turntable');
  }

  preload() {
    loadSheets(this, 'props/turntable', { assets: ASSETS, maxTextureSize: Number(query.get('max') ?? Infinity) });
  }

  create() {
    enableSheetLighting(this, { ambient: 0x2c2a38 });
    const names = ['S', 'W', 'N', 'E'].flatMap((d) => [0, 1].map((f) => `${d}_${f}`));
    // Cells are 192 px: a sprite's frame sits at its own pivot, so each is placed by the middle of its cell.
    names.forEach((name, i) => {
      const sprite = litSprite(this, 0, 0, 'props/turntable', name);
      const col = Math.floor(i / 2);
      const row = i % 2;
      sprite.setPosition(col * 192 + sprite.originX * sprite.frame.cutWidth, row * 192 + sprite.originY * sprite.frame.cutHeight);
    });
    this.lights.addLight(384, 40, 1200, 0xffffff, 1.2, 160);
    const texture = this.textures.get('props/turntable');
    page.turntable = () => ({ sources: texture.source.length, dataSources: texture.dataSource.length, frames: texture.getFrameNames() });
    page.ready = true;
  }
}

/** Three sheets that differ only in what their atlas says about the filter. */
class FilterScene extends Phaser.Scene {
  constructor() {
    super('filters');
  }

  preload() {
    loadSheets(this, ['props/sphere', 'props/sphere-nearest', 'props/sphere-linear'], { assets: ASSETS });
  }

  create() {
    page.filters = () =>
      Object.fromEntries(['props/sphere', 'props/sphere-nearest', 'props/sphere-linear'].map((key) => {
        const texture = this.textures.get(key);
        return [key, { source: texture.source.map((s) => s.scaleMode), data: texture.dataSource.map((s) => s.scaleMode) }];
      }));
    window.FilterMode = Phaser.Textures.FilterMode;
    page.ready = true;
  }
}

/** Colors the test knows: the glow, a flat piece's color, and the ambient light. */
const COLORS = { emissive: [255, 128, 0], emissive2: [0, 200, 255], flat: [200, 120, 60], ambient: [0x80, 0x80, 0x40] } as const;

/** A canvas texture of `cells` (frame name to a rectangle), each filled with a color. */
function canvasOf(size: number, fills: { x: number; y: number; w: number; h: number; rgb: readonly number[] }[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  for (const { x, y, w, h, rgb } of fills) {
    context.fillStyle = `rgb(${rgb.join(',')})`;
    context.fillRect(x, y, w, h);
  }
  return canvas;
}

/**
 * Textures of known pixels. `synth` has a gray block on the left of each frame (the sprite) and, in its emissive map, a colored block on the right, in another place for each frame,
 * where the sprite draws nothing: so a pixel there is the overlay's alone, whatever the light does to the sprite. `flat` has no normal map.
 */
class SynthScene extends Phaser.Scene {
  constructor() {
    super('synth');
  }

  create() {
    const neutral = canvasOf(64, [{ x: 0, y: 0, w: 64, h: 64, rgb: [128, 128, 255] }]);
    const gray = [150, 150, 150];
    // Frame `a` is the top half of the 64 x 64 picture, frame `b` the bottom half (each 64 x 32).
    const color = canvasOf(64, [{ x: 0, y: 4, w: 24, h: 24, rgb: gray }, { x: 0, y: 36, w: 24, h: 24, rgb: gray }]);
    const glow = canvasOf(64, [{ x: 40, y: 4, w: 16, h: 8, rgb: COLORS.emissive }, { x: 40, y: 52, w: 16, h: 8, rgb: COLORS.emissive }]);
    const texture = this.textures.addCanvas('synth', color)!;
    texture.setDataSource(neutral);
    texture.add('a', 0, 0, 0, 64, 32);
    texture.add('b', 0, 0, 32, 64, 32);
    const emissive = this.textures.addCanvas('synth:emissive', glow)!;
    emissive.add('a', 0, 0, 0, 64, 32);
    emissive.add('b', 0, 0, 32, 64, 32);
    // A second sheet with the same frame names and a glow of another color and place, and a third with no emissive map: what a character's clips are (idle, run, a sheet with no glow).
    const color2 = canvasOf(64, [{ x: 0, y: 4, w: 24, h: 24, rgb: gray }, { x: 0, y: 36, w: 24, h: 24, rgb: gray }]);
    const glow2 = canvasOf(64, [{ x: 40, y: 18, w: 16, h: 8, rgb: COLORS.emissive2 }, { x: 40, y: 50, w: 16, h: 8, rgb: COLORS.emissive2 }]);
    for (const key of ['synth2', 'bare']) {
      const texture2 = this.textures.addCanvas(key, color2)!;
      texture2.setDataSource(neutral);
      texture2.add('a', 0, 0, 0, 64, 32);
      texture2.add('b', 0, 0, 32, 64, 32);
    }
    const emissive2 = this.textures.addCanvas('synth2:emissive', glow2)!;
    emissive2.add('a', 0, 0, 0, 64, 32);
    emissive2.add('b', 0, 0, 32, 64, 32);
    this.textures.addCanvas('flat', canvasOf(32, [{ x: 0, y: 0, w: 32, h: 32, rgb: COLORS.flat }]));

    enableSheetLighting(this, { ambient: (COLORS.ambient[0] << 16) | (COLORS.ambient[1] << 8) | COLORS.ambient[2] });
    const light = this.lights.addLight(160, 120, 400, 0xffffff, 1.5, 60);
    let sprite: Phaser.GameObjects.Image | null = litSprite(this, 100, 100, 'synth', 'a').setOrigin(0, 0);
    const overlay = emissiveOverlay(sprite)!;
    const late = litSprite(this, 180, 150, 'bare', 'a').setOrigin(0, 0);
    const lateOverlay = emissiveOverlay(late)!;
    const describe = (o: Phaser.GameObjects.Image) => ({ key: o.texture.key, frame: o.frame.name, visible: o.visible });
    // The flat sprite is by itself: a light on it moves nothing.
    litSprite(this, 200, 60, 'flat').setOrigin(0, 0);

    page.synth = {
      setFrame: (name) => sprite?.setFrame(name),
      moveLight: (x, y) => void light.setPosition(x, y),
      overlayFrame: () => (overlay.active ? overlay.frame.name : null),
      destroySprite: () => {
        sprite?.destroy();
        sprite = null;
      },
      // Where each block is on the canvas: the sprite is at (100, 100) with its top left as its origin; frame `a` shows rows 4 to 27, `b` rows 36 to 59 of its picture.
      blocks: { color: { a: { x: 100, y: 100 + 4 }, b: { x: 100, y: 100 + 4 } }, glow: { a: { x: 100 + 40, y: 100 + 4 }, b: { x: 100 + 40, y: 100 + 20 } }, flat: { x: 200, y: 60 } },
      colors: { emissive: [...COLORS.emissive], flat: [...COLORS.flat], ambient: [...COLORS.ambient] },
      overlayLighting: () => overlay.lighting,
      overlayAdditive: () => overlay.blendMode === Phaser.BlendModes.ADD,
      setTexture: (key, frame) => void sprite?.setTexture(key, frame),
      overlay: () => describe(overlay),
      late: { setTexture: (key, frame) => void late.setTexture(key, frame), overlay: () => describe(lateOverlay), at: { x: 180, y: 150 } },
      glow2: { blocks: { a: { x: 100 + 40, y: 100 + 18 }, b: { x: 100 + 40, y: 100 + 18 } }, color: [...COLORS.emissive2] },
    };
    page.ready = true;
  }
}

const scenes: Record<string, Phaser.Types.Scenes.SceneType> = {
  ball: BallScene,
  turntable: TurntableScene,
  filters: FilterScene,
  synth: SynthScene,
};

const game = new Phaser.Game(withDiorama({
  type: Phaser.WEBGL,
  parent: 'game',
  width: SIZE.width,
  height: SIZE.height,
  transparent: true,
  banner: false,
  audio: { noAudio: true },
  scale: { mode: Phaser.Scale.NONE, zoom: 1 },
  scene: scenes[which],
  // WebGL keeps the frame it drew, so the test can read it after the step.
  render: { preserveDrawingBuffer: true },
  callbacks: { postBoot: sleepOnStart },
}));
page.step = manualClock(game);
page.pixels = (x, y, width, height) => {
  const copy = document.createElement('canvas');
  copy.width = game.canvas.width;
  copy.height = game.canvas.height;
  copy.getContext('2d')!.drawImage(game.canvas, 0, 0);
  return Array.from(copy.getContext('2d')!.getImageData(x, y, width, height).data);
};
