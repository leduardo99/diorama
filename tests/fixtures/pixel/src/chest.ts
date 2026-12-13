import { definePixelAsset, type PixelContext } from '@diorama/pixel';
import lock from '../style.lock.json' with { type: 'json' };

type Ctx = PixelContext<keyof typeof lock.palette.tokens>;

/** The body of the chest, the same in every state and frame. */
function body(ctx: Ctx): void {
  ctx.rect(2, 8, 12, 6, 'amber.1');
  ctx.rect(2, 11, 12, 1, 'amber.0');
}

/** The lid sits on the body, with a latch. */
function closed(ctx: Ctx): void {
  body(ctx);
  ctx.rect(2, 5, 12, 3, 'amber.2');
  ctx.rect(7, 7, 2, 2, 'neutral.3');
  ctx.outline();
}

/** The lid stands open behind the body, and the inside shows. */
function open(ctx: Ctx): void {
  body(ctx);
  ctx.rect(3, 6, 10, 2, 'neutral.1');
  ctx.rect(3, 2, 10, 4, 'amber.2');
  ctx.outline();
}

/** The lid on its way: lifted by a pixel, then standing at an angle. */
function between(ctx: Ctx, step: number): void {
  body(ctx);
  if (step === 1) {
    ctx.rect(3, 7, 10, 1, 'neutral.1');
    ctx.rect(2, 4, 12, 3, 'amber.2');
  } else {
    ctx.rect(3, 6, 10, 2, 'neutral.1');
    ctx.rect(3, 3, 10, 3, 'amber.2');
  }
  ctx.outline();
}

/**
 * A 16x16 chest with two stills, closed and open, and a transition of four frames between them. The first frame of the transition is the closed
 * still and the last one is the open still (they call the same drawings), a `creak` event sits on the third frame, and the clip plays once.
 */
export const chest = definePixelAsset({
  lock,
  width: 16,
  height: 16,
  pivot: { x: 8, y: 15 },
  states: { closed, open },
  clips: {
    opening: { frames: 4, fps: 8, from: 'closed', to: 'open', events: [{ frame: 2, name: 'creak' }] },
  },
  render(ctx) {
    const frame = ctx.clip!.frame;
    if (frame === 0) ctx.drawState('closed');
    else if (frame === 3) ctx.drawState('open');
    else between(ctx, frame);
  },
});
