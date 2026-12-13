import { definePixelTileSet, type TileContext } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** The channel: its water is 6 pixels wide, 5 to 10 across the tile, and every arm of it reaches the tile's edge at exactly those pixels. */
const FROM = 5;
const TO = 10;
const SIZE = 16;

/** Whether a pixel of a tile with the given open edges is water: the hub in the middle and an arm to each open edge. */
function isWater(mask: number, x: number, y: number): boolean {
  const across = x >= FROM && x <= TO;
  const down = y >= FROM && y <= TO;
  if (across && down) return true;
  return (across && ((mask & 1) !== 0 && y < FROM || (mask & 4) !== 0 && y > TO)) || (down && ((mask & 8) !== 0 && x < FROM || (mask & 2) !== 0 && x > TO));
}

/**
 * One tile of a river on grass: a channel of water with a one pixel sandy bank, open on the edges the mask names (north 1, east 2,
 * south 4, west 8). The water is two neighbouring blues, dithered, deeper away from the bank: the step is the same along every arm, so two
 * tiles that are open to each other meet with the same pixels on both sides of their edge.
 */
function river(mask: number) {
  return ({ rect, set, dither }: TileContext<keyof typeof lock.palette.tokens>) => {
    rect(0, 0, SIZE, SIZE, 'green.1');
    for (const [x, y] of [[1, 1], [14, 2], [2, 13], [13, 14]] as const) set(x, y, 'green.2');
    const bank = (x: number, y: number): boolean => isWater(mask, x + 1, y) || isWater(mask, x - 1, y) || isWater(mask, x, y + 1) || isWater(mask, x, y - 1);
    // Distance to the bank through the water, 1 beside it; the level of the dither follows it, and the arms are long enough that it is the same at every edge.
    const depth = (x: number, y: number): number => {
      let d = 1;
      while (d < 3) {
        let near = false;
        for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++) if (!isWater(mask, x + dx, y + dy) && x + dx >= 0 && y + dy >= 0 && x + dx < SIZE && y + dy < SIZE) near = true;
        if (near) return d;
        d++;
      }
      return 3;
    };
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (isWater(mask, x, y)) dither({ x, y, w: 1, h: 1 }, 'blue.1', 'blue.2', [12, 5, 0][depth(x, y) - 1]);
        else if (bank(x, y)) set(x, y, 'amber.2');
      }
    }
  };
}

/** A Wang set of 16 river tiles, one for each combination of open edges: it is how a river, a road or a wall is made from edges alone. */
export const waterTiles = definePixelTileSet({
  lock,
  template: 'wang16',
  size: SIZE,
  tiles: Object.fromEntries(Array.from({ length: 16 }, (_, mask) => [mask, river(mask)])),
});
