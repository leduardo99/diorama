import { definePixelTileSet } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/**
 * A 16 px dirt path across grass: a blob set drawn as the north west quarter in its five looks (8 by 8 pixels each); the other three
 * quarters are its mirrors (`mirrorOk`), so 47 tiles come from 5 small drawings. `g` grass, `t` a tuft of it, `r` the rim of the path,
 * `d` dirt, `s` a speck in the dirt. The grass border is 3 pixels deep and the rim is the pixel between grass and dirt, so every tile that
 * is open on a side has the same pixels along that side and meets its neighbour with no step.
 */
export const path = definePixelTileSet({
  lock,
  template: 'blob47',
  size: 16,
  mirrorOk: true,
  legend: { g: 'green.1', t: 'green.2', r: 'amber.1', d: 'amber.2', s: 'amber.3' },
  quadrants: {
    nw: {
      // Open to the west and to the north, and to the corner between: all dirt.
      inner: ['dddddddd', 'dddddddd', 'dddddddd', 'dddddddd', 'ddddsddd', 'dddddddd', 'dddddddd', 'dddddddd'],
      // Open to the west only: the grass lies along the top.
      edgeA: ['gggggggg', 'gtgggggg', 'gggggtgg', 'rrrrrrrr', 'dddddddd', 'dddddddd', 'dddddddd', 'dddsdddd'],
      // Open to the north only: the grass lies along the left.
      edgeB: ['gggrdddd', 'gggrdddd', 'ggtrdddd', 'gggrdddd', 'gggrdddd', 'gtgrdddd', 'gggrdddd', 'gggrdddd'],
      // Open to neither: the grass wraps the corner and the path turns it, rounded.
      outer: ['gggggggg', 'gtgggggg', 'gggggtgg', 'ggggrrrr', 'gggrdddd', 'ggtrdddd', 'gggrdddd', 'gggrdddd'],
      // Open to the west and the north but not to the corner between: a small bite of grass.
      notch: ['gggrdddd', 'gtgrdddd', 'gggrdddd', 'rrrrdddd', 'dddddddd', 'dddddddd', 'dddddddd', 'dddddddd'],
    },
  },
});
