# Animation and review (pixel projects)

**Purpose.** Animate a pixel prop or effect frame by frame and keep it honest: clips with holds, offsets and events, still states and the transitions between them, the three exact checks that hold an animation together, and the review images that show what no check can judge.

**Reference.** The calls are in [`docs/api/pixel.md`](../../api/pixel.md). The drawing calls are in [02 Drawing](02-drawing.md) and the atlas fields in [the atlas contract](../rig/04-atlas-contract.md). The code is in `packages/pixel/src/`.

---

## 1. Clips

A pixel asset animates by frames: the clock is `t = frame / frames`, a frame is a whole cell and a move is a whole number of pixels. `clips` declares what plays, and `render(ctx)` draws each frame of each clip, told which one by `ctx.clip` (`name`, `frame`, `frames`, `t`). In a clip `ctx.frame`, `ctx.frameCount` and `ctx.t` are the clip's own.

<!-- docs:allow-long -->
```ts
import { definePixelAsset, type StyleSource } from '@diorama/pixel';
export const lamp = (lock: StyleSource) => definePixelAsset({
  lock, width: 16, height: 16, pivot: { x: 8, y: 15 },
  clips: { flicker: { frames: 3, loop: true, fps: 8, holds: [2, 1, 1] } },
  render(ctx) {
    ctx.rect(7, 9, 2, 6, 'amber.0');
    ctx.rect(6, 4 + ctx.clip!.frame % 2, 4, 5, 'amber.2');
    ctx.outline();
  },
});
```

The sheet's strip is the still states first (section 3) and then the frames of each clip, in the order they are declared. Leave `frames` out when an asset has `clips` or `states`: the strip is made of them.

| Field | What it says |
| :--- | :--- |
| `frames` | How many frames the clip draws. |
| `loop` | The clip plays its last frame and then its first again. Default false. |
| `fps` | The speed of this clip, written to `meta.data.clips`; it defaults to the asset's. A sheet has one `meta.fps` for players: an asset with one clip and no `fps` of its own takes the clip's, and an asset with several clips keeps its own `fps` (default 5), so give it one. |
| `holds` | How many ticks each frame stays, one whole number from 1 per frame. A hold is written to the atlas as the same index again: `holds: [2, 1, 1, 2]` over 4 frames is `animations: [0, 0, 1, 2, 3, 3]`, so a player needs nothing new. |
| `offsets` | A whole-pixel `{ x, y }` shift for each frame (section 2). |
| `events` | Named moments, `{ frame, name }`, each on a frame of the clip. |
| `from`, `to` | A transition between two still states (section 3). |

What a game reads goes to `meta.animations` (the cells each name plays) and to `meta.data`: `clips` in the shape scenery pieces use, `states`, and `offsets` by clip name. These asset data have no engine role, because an engine role's data has no field for offsets; leave `data.role` out.

## 2. Offsets

An offset moves a whole frame by whole pixels: a torch that sways one pixel to the right, a spark that drifts up. The asset applies it to the finished cell, so the drawing stays where you drew it and the move is written once, in the clip:

<!-- docs:allow-long -->
```ts
import type { PixelClipInput } from '@diorama/pixel';
export const sway: PixelClipInput = { frames: 4, loop: true, offsets: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }] };
```

Offsets are absolute from the drawing as the clip draws it, so what the checks see between two frames is the difference of their offsets. Leave offsets off the first and last frame of a transition: they shift the drawing, so that frame could no longer equal its still pixel for pixel (AN-02). An offset that would push a drawn pixel out of the cell is an error: draw the clip with room around it.

## 3. States and transitions

A still state is a name and a drawing, one cell of the strip. A transition is a clip with `from` and `to` that join two states. Its first frame is the `from` still and its last frame is the `to` still, so the game shows no jump where the clip starts or ends. `ctx.drawState(name)` draws a still into the current cell, which is the way to make both ends equal:

<!-- docs:allow-long -->
```ts
import { definePixelAsset, type PixelContext, type StyleSource } from '@diorama/pixel';
const shut = (ctx: PixelContext): void => ctx.rect(3, 6, 10, 8, 'amber.1');
const ajar = (ctx: PixelContext): void => { ctx.rect(3, 6, 10, 8, 'amber.1'); ctx.rect(5, 8, 6, 4, 'amber.0'); };
export const hatch = (lock: StyleSource) => definePixelAsset({
  lock, width: 16, height: 16, pivot: { x: 8, y: 15 },
  states: { shut, ajar },
  clips: { opening: { frames: 3, from: 'shut', to: 'ajar', events: [{ frame: 1, name: 'creak' }] } },
  render(ctx) {
    const frame = ctx.clip!.frame;
    if (frame === 0) ctx.drawState('shut');
    else if (frame === 2) ctx.drawState('ajar');
    else { ctx.rect(3, 6, 10, 8, 'amber.1'); ctx.rect(6, 9, 4, 2, 'amber.0'); }
  },
});
```

Each state is also a one-cell entry of `meta.animations`, so a game looks a still up by its name.

## 4. The checks

Every frame of a clip is a cell, so the palette and alpha checks (PX-01, PX-03) and the rest of the exact checks already judge each one. Three more look at the motion itself. They say nothing of a sheet with no clips, and they judge each direction of a sheet by itself. Read the rule with `npm run rules -- show <id>`.

| Rule | It reports | Fix |
| :--- | :--- | :--- |
| AN-01 | A loop whose closing step (last frame back to the first) is bigger than the biggest step inside the clip, steps counted in differing pixels. | Change the last frame so it leads into the first as gently as the others lead into each other. |
| AN-02 | A transition whose first frame is not its `from` still, or whose last frame is not its `to` still, with the pixels that differ. | Draw both ends with `ctx.drawState`. |
| AN-03 | A frame whose drawn part sits shifted from the one before by more than the offsets declare; 1 pixel is a jitter and more is motion the clip did not declare. | Draw every frame in the same place, or declare the move as offsets. |

AN-03 judges a shift of the whole drawn part, the box around every drawn pixel keeping its size and moving its corner. A frame that changes the box (a flame that grows, a lid that lifts) is not a shift and is left to the eye. A clip that deliberately bounces one pixel declares it as an offset, which is what turns a jitter into a move.

When one of them is deliberate, accept it in the lock with an override `{ "target": "<sheet>", "field": "rule:AN-03", "reason": "..." }`; the finding is then listed as a deviation and does not fail `check`.

## 5. Review images

An exact check says what is wrong in numbers; what no check can measure is looked at in the review images, which `npm run review -- <project> <sheet>` writes for any sheet of any project and the judgment rules `J-01` to `J-07` ask questions of. They are described in the `diorama-review` skill ([.agents/skills/diorama-review/SKILL.md](../../../.agents/skills/diorama-review/SKILL.md)).
