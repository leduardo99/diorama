import { definePixelAsset } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

/** The top rows of the flame in each of its four looks, as `[row, first column, width]`: the tip leans and the next row follows it. The widest rows below are the same in every look, so the drawn part keeps its size. */
const TIPS: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [[2, 7, 2], [3, 6, 3]],
  [[2, 6, 2], [3, 6, 3]],
  [[2, 7, 2], [3, 7, 3]],
  [[2, 7, 2], [3, 6, 3]],
];

/**
 * A 16x16 torch on a bracket, a loop of four frames. The flame flickers inside the same box every frame, the second and third frames are
 * shown one pixel to the right (a sway the clip declares as offsets), the first and last frame stay a little longer (holds), and the last frame
 * leads back into the first because it differs from it by two pixels only.
 */
export const torch = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 15 },
  clips: {
    flicker: {
      frames: 4,
      loop: true,
      fps: 8,
      holds: [2, 1, 1, 2],
      offsets: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }],
    },
  },
  render(ctx) {
    const look = ctx.clip!.frame;
    ctx.rect(7, 8, 3, 7, 'amber.0');
    ctx.rect(6, 7, 5, 2, 'neutral.2');
    for (const [row, x, w] of TIPS[look]) ctx.rect(x, row, w, 1, 'amber.2');
    ctx.rect(5, 4, 5, 3, 'amber.2');
    ctx.rect(6, 4, 3, 2, 'amber.3');
    if (look === 3) ctx.rect(7, 4, 1, 1, 'amber.2');
    if (look === 1) ctx.rect(7, 5, 1, 1, 'amber.2');
    ctx.outline();
  },
});
