import { definePixelAsset, type PixelContext } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

type Ctx = PixelContext<keyof typeof lock.palette.tokens>;

/** AN-01: a loop that grows one column a frame (each step is one column and its outline) and comes back to its first frame at once: the closing step is three columns. The one finding of this sheet, on its last frame. */
export const loopJump = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  clips: { grow: { frames: 4, loop: true } },
  render(ctx) {
    ctx.rect(3, 5, 4 + ctx.clip!.frame, 6, 'amber.1');
    ctx.outline();
  },
});

/** The two stills of the transition below: a slab, and the same slab with a dark opening. */
function slab(ctx: Ctx): void {
  ctx.rect(3, 4, 10, 9, 'amber.1');
  ctx.outline();
}
function slabOpen(ctx: Ctx): void {
  ctx.rect(3, 4, 10, 9, 'amber.1');
  ctx.rect(5, 7, 6, 4, 'amber.0');
  ctx.outline();
}

/** AN-02: a transition from `closed` to `open` whose last frame has one pixel of the opening that the `open` still does not have. The one finding of this sheet, on the last frame. */
export const badTransition = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  states: { closed: slab, open: slabOpen },
  clips: { opening: { frames: 3, from: 'closed', to: 'open' } },
  render(ctx) {
    const frame = ctx.clip!.frame;
    if (frame === 0) ctx.drawState('closed');
    else if (frame === 2) {
      ctx.drawState('open');
      ctx.set(6, 8, 'amber.1');
    } else {
      ctx.rect(3, 4, 10, 9, 'amber.1');
      ctx.rect(6, 8, 4, 2, 'amber.0');
      ctx.outline();
    }
  },
});

/** AN-03: four frames of a block, the last two drawn one pixel to the right of the first two, with no offsets declared. The one finding of this sheet, on the third frame. */
export const jitter = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 14 },
  clips: { step: { frames: 4 } },
  render(ctx) {
    ctx.rect(ctx.clip!.frame < 2 ? 4 : 5, 5, 6, 7, 'amber.1');
    ctx.outline();
  },
});
