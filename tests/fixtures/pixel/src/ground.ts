import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** A tuft of grass, five by three: `a` the dark root, `b` the blade, `c` its lit tip. */
const TUFT = ['..c..', '.cbc.', 'abbba'];

/**
 * A 16x16 ground tile that repeats: a flood-filled base with tufts drawn from an ASCII matrix. A tuft that crosses the right edge is
 * drawn again 16 pixels to the left, so the tile meets itself on every side.
 */
export const ground = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 0, y: 0 },
  data: { kind: 'ground', tileable: true },
  render({ floodFill, drawMatrix, set }) {
    floodFill(0, 0, 'green.1');
    const legend = { a: 'green.0', b: 'green.2', c: 'green.3' } as const;
    for (const [x, y] of [[2, 3], [10, 1], [6, 9], [13, 12]] as const) {
      drawMatrix(TUFT, legend, x, y);
      drawMatrix(TUFT, legend, x - 16, y);
    }
    set(4, 13, 'amber.1');
    set(11, 6, 'amber.1');
  },
});
