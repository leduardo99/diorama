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

An exact check says what is wrong in numbers. A lot of what makes a piece look hand-made cannot be measured: whether the form has volume, whether the outline tells the shape, whether the motion reads. Those are the **judgment rules**, `J-01` to `J-07`: each has no check and no threshold, so it never passes, fails or scores. It names the review image that shows what it asks of a reviewer, and the reviewer, you or the person you work for, looks at that image and judges.

```sh
npm run review -- <project> <sheet> [--with <sheet>] [--kind <kind>] [--clip <name>] [--zoom N]
```

The images are made from the same render `export` writes (the project's render cache), so what you look at is what ships, and they are written to `<project>/review/<sheet>.<kind>.png`, never to `assets/`. The command prints where it wrote each one and which judgment rule asks what to look for in it, and says nothing else. Every image sits on one flat gray, the middle of the darkest and lightest colors of the style lock, and is enlarged by a whole number (`--zoom`, default 4) except the one-to-one image, which never is.

| Image | What it shows | Rule | Look for |
| :--- | :--- | :--- | :--- |
| `gray` | Every color as its gray, with whole-number weights. | J-01 | A lit side and a shaded side in a few large clusters; steps that are plainly different grays. A form of two flat grays has no volume, a gradient of near-equal grays has no steps, and rings of value that follow the outline inward are pillow shading. |
| `silhouette` | Every drawn pixel in the darkest color of the lock, on the lightest. | J-02 | The piece told from the others of its set by its outline alone; a part that hides inside the body. |
| `flipped` | Each frame mirrored left to right. | J-03 | A shoulder higher than the other, a lean nobody asked for, parts that do not match their twin. The light now comes from the other side; that is the mirror. |
| `one-to-one` | Each frame at its own size, never enlarged. | J-04 | Whether it still reads with no enlargement at all, a stricter view than the game's own whole-number scale. |
| `side-by-side` | The first frame of the sheet beside the first frame of another sheet. | J-05 | The same outline, the same number of steps, the same light and detail. By default the partner is the first other sheet of its folder; `--with` names one. |
| `filmstrip` | The frames of a clip in a row, a held frame counted once, and the still states a transition joins at its ends. | J-06 | Poses that show the action beginning, happening and ending; a frame that only repeats the one before. |
| `onion-skin` | Each frame of a clip with the frame before it in the darkest color of the lock and the frame after it in the lightest, behind it. The ends of a loop meet. | J-07 | Ghosts at the same distance on both sides for a steady motion; a planned change for an eased one. |

`--kind` writes one image, `--clip` limits the strips to one clip (a file name ends in the clip's name only when a sheet declares more than one), and a sheet of one frame has no onion skin, which the command says. Read a rule's reasons and sources with `npm run rules -- show J-01`.

<!-- docs:allow-long -->
```ts
import { filmstrip, onionSkin, pictureOf, IndexedBuffer, type Rgb } from '@diorama/pixel';

const ink: Rgb = [20, 20, 30];
const paper: Rgb = [230, 225, 210];
function frame(x: number) {
  const buffer = new IndexedBuffer(8, 8);
  buffer.set(x, 4, 1);
  return pictureOf(buffer, [ink]);
}
// Three frames of a dot that moves two pixels a frame, with the frame before and the frame after behind the middle one.
const ghosted = onionSkin(frame(1), frame(3), frame(5), { before: ink, after: paper });
const strip = filmstrip([frame(1), frame(3), frame(5)], 2);
```

The images are pictures made of whole numbers and nothing else: the same sheet gives the same bytes. They are not exports and are not gated by the image check, so a change to how one is drawn is held by its unit test only.
