import { EDGE_BITS, definePixelAsset, definePixelTileSet, type TileContext } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** The channel of the river tiles: 6 pixels wide, 5 to 10 across a 16 px tile, with a one pixel bank. Three colors a cell, so the lock's budget of 4 holds. */
const SIZE = 16;
const FROM = 5;
const TO = 10;

/** Whether a pixel of a river tile open on the edges `mask` names (north 1, east 2, south 4, west 8) is water. `narrowEast` leaves the last row of the east arm dry. */
function isWater(mask: number, x: number, y: number, narrowEast: boolean): boolean {
  const across = x >= FROM && x <= TO;
  const down = y >= FROM && y <= TO;
  if (across && down) return true;
  if (across && (((mask & 1) !== 0 && y < FROM) || ((mask & 4) !== 0 && y > TO))) return true;
  return down && (((mask & 8) !== 0 && x < FROM) || ((mask & 2) !== 0 && x > TO && !(narrowEast && y === TO)));
}

/** One tile of the river: land, a bank next to the water and the water. */
function river(mask: number, narrowEast = false) {
  return ({ rect, set }: TileContext<keyof typeof lock.palette.tokens>) => {
    rect(0, 0, SIZE, SIZE, 'green.1');
    const water = (x: number, y: number) => isWater(mask, x, y, narrowEast);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (water(x, y)) set(x, y, 'blue.1');
        else if (water(x + 1, y) || water(x - 1, y) || water(x, y + 1) || water(x, y - 1)) set(x, y, 'amber.2');
      }
    }
  };
}

/** TL-01: a ground tile that says it repeats, with one pixel missing from its left edge (a slit between two drawn pixels, so no rule about an outline sees it) that the right edge does not have: the one finding of this sheet, 1 row. */
export const seam = definePixelAsset({
  lock,
  width: SIZE,
  height: SIZE,
  pivot: { x: 0, y: 0 },
  data: { kind: 'ground', tileable: true },
  render({ rect, buffer }) {
    rect(0, 0, SIZE, SIZE, 'green.1');
    buffer.set(0, 6, 0);
  },
});

/** The masks of a Wang set that the bad sets leave out or draw. */
const ALL = Array.from({ length: 16 }, (_, mask) => mask);

/** TL-03: an edges tile set whose table lacks the masks 5 and 10 (the two straight rivers): the one finding of this sheet. */
const KEPT = ALL.filter((mask) => mask !== 5 && mask !== 10);
export const missingMask = definePixelAsset({
  lock,
  width: SIZE,
  height: SIZE,
  frames: KEPT.length,
  pivot: { x: SIZE / 2, y: SIZE / 2 },
  data: { role: 'tile', connect: 'edges', maskBits: { ...EDGE_BITS }, tiles: KEPT.map((mask, frame) => ({ frame, mask, variant: 0 })), variants: 1, layer: 0 },
  render(ctx) {
    river(KEPT[ctx.frame])(ctx as never);
  },
});

/** TL-04: a full river set in which the tile open only to the east is one row short of water at its east edge, so it does not meet the tiles that are open to the west there. */
export const edgeMismatch = definePixelTileSet({
  lock,
  template: 'wang16',
  size: SIZE,
  tiles: Object.fromEntries(ALL.map((mask) => [mask, river(mask, mask === 2)])),
});
