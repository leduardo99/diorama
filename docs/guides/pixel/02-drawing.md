# Drawing (pixel projects)

**Purpose.** Draw a pixel asset from the project's tokens and whole numbers: the three ways to put pixels in a cell, the outline pass that finishes it, shading from the light, the integer transforms and a tile that repeats. Nothing here can make a color, a blend or a soft edge, so the asset keeps the palette of the lock.

**Reference.** The calls are in [`docs/api/pixel.md`](../../api/pixel.md). The lock they read is the strict schema in `packages/schema/src/style-lock.ts`; `npm run style-lock -- show <project>` lists what a project's lock holds. The code is in `packages/pixel/src/`.

---

## 1. An asset is a function of the lock

A pixel sheet exports `definePixelAsset({ lock, width, height, pivot, render })`. `render(ctx)` is called once for each frame and direction with an empty cell, and draws with the calls below. Every color is a token name of `style.lock.json`; an unknown name is an error that lists the closest ones, and a color, a fraction or an angle cannot be written at all.

```ts
import type { PixelContext } from '@diorama/pixel';
export const draw = (ctx: PixelContext): void => ctx.rect(2, 2, 12, 12, 'neutral.2');
```

**Read the lock through `ctx`, not through the imported JSON.** `ctx.style` (`size`, `outline`, `light`, `facings`, `ramps`), `ctx.ramp(name)` and the token names record what the drawing reads, so an edit of something the sheet never read re-renders nothing and changes no hash. Reading `lock.palette.tokens.x` or `lock.light` straight from the JSON import bypasses that record, and an edit of that field would be served from the cache.

## 2. Three ways to draw

All three write into the same indexed buffer, with no browser.

| Path | Calls | Use it for |
| :--- | :--- | :--- |
| Integer primitives | `set`, `hLine`, `vLine`, `rect`, `rectOutline`, `line`, `ellipse`, `floodFill`, `mirrorH`, `mirrorV`, `stamp` | Blocks, lines, symmetric parts. |
| ASCII matrices | `drawMatrix(rows, legend, x, y)` | Small sprites and details drawn by eye, one character per pixel. |
| Vector silhouettes | `fillContours(contours, rule, token)` | A shape that is easier to describe by its outline than to place pixel by pixel. |

A rectangle covers `[x, x + w)` by `[y, y + h)`, so two rectangles that share an edge leave no gap and no overlap. A call that reaches past the cell is clipped. Where two calls draw the same pixel, the later one wins.

## 3. Vector silhouettes

`fillContours` fills a pixel if its centre is inside the outline, with no antialiasing. Contours are lists of `{ x, y }` points in cell pixels, and the points may be fractions: the shape is described freely and the pixels are decided by the centres. The spans are half-open, so two shapes that share an edge neither overlap nor leave a seam.

```ts
import { Polygon } from '@diorama/draw';
import type { PixelContext } from '@diorama/pixel';
export const fillBanner = (ctx: PixelContext): void => ctx.fillContours([Polygon.diamond(10, 16).translate(8, 8).toPoints()], 'nonzero', 'red.1');
```

The rule says what is inside. `nonzero` counts windings: a hole is a contour wound the opposite way. `evenodd` counts crossings: any contour inside another is a hole. A shape with holes gives them in `shape.regions` (`outer` and `holes`); pass them all.

The pixel package does not import `@diorama/draw`; the project turns a shape into points and passes them. Use polygons and ellipses: they give their corners, so a curved edge is only as round as the points you ask for.

## 4. The outline pass

The outline follows the lock's rule, `none`, `single` or `selective`, and is the last step of a cell, after every part is drawn:

<!-- docs:allow-long -->
```ts
import type { PixelContext } from '@diorama/pixel';
export function finish(ctx: PixelContext): void {
  ctx.rect(4, 4, 8, 8, 'amber.1');
  ctx.outline();
}
```

What the pass does:

- It puts a one pixel line on the clear pixels that touch the shape on a side (up, down, left, right), never on a diagonal, so a convex corner has no corner pixel.
- It leaves out a pixel that only bends the line by one step, such as the one at the inside corner of an L, until no such bend is left. The line has no double, and `isDoublePixel` is the predicate that checks it.
- `single` colors the line with the lock's `outline.token`.
- `selective` colors each pixel of the line from the fill it touches: one step up the fill's ramp on the side that faces the light, one step down on the others. Where that would be the fill's own color (the fill is at the end of its ramp, as the edges of a shaded shape are) or the fill is in no ramp, the line takes the outline token, so it never vanishes into the fill.

Mirror a finished cell and run the pass again; do not mirror its line, or the lit side lands on the wrong edge. A drawing of several parts runs the pass once, on the composed cell.

The pass is called, not applied: every asset of a project whose lock has an outline rule calls `ctx.outline()` as its last step, or declares `outline: false` with the override below.

### Drawing the outline by hand

An asset that draws its own outline declares `outline: false`. The lock allows it only through an override recorded in `style.lock.json`, so the deviation is a decision someone can read:

```json
{ "target": "props/lantern", "field": "outline", "value": false, "reason": "a hand-inked rim that follows the glass" }
```

`target` is the asset's id (its sheet path without `.ts`, or the `id` it sets) or a glob such as `props/*`; the reason must not be empty. Without the override the export of the sheet fails and the message gives this line to add. An asset with `outline: false` cannot call `ctx.outline()`.

## 5. Shading from the light

`ctx.shade(region, normal, ramp)` repaints the pixels of a box that are not clear with a step of a ramp, from the way the surface faces against the lock's light. `normal(x, y)` returns `{ x, y, z }` (x to the right, y down, z toward the viewer); only its direction counts. The step is the largest whole number of ramp steps that the facing reaches: the more a pixel faces the light, the lighter it is, and a pixel turned across or away is the darkest.

<!-- docs:allow-long -->
```ts
import type { PixelContext } from '@diorama/pixel';
export function dome(ctx: PixelContext): void {
  ctx.ellipse(2, 2, 12, 12, 'red.1', true);
  ctx.shade({ x: 0, y: 0, w: 16, h: 16 }, (x, y) => ({ x: (x - 7.5) / 6, y: (y - 7.5) / 6, z: 1 }), ctx.ramp('red'));
}
```

There is deliberately no distance to an edge: shading that darkens toward the rim and lightens toward the middle ignores where the light is and reads as a pillow. Give the normal of the surface you mean, a flat top, a side, a dome, and draw the shape before you shade it. You can still shade by hand with ramp tokens.

The light is one of eight directions (`n` to `nw`, naming the side it comes from) or a vector; a vector is reduced to the nearest of the eight. `nw` lights the north and west sides.

## 6. Integer transforms

A finished buffer moves by whole pixels only, and each call returns a new buffer. There is no arbitrary rotation and no resampling: they would blend pixels, and a blended pixel is a color the palette does not have.

| Call | Does |
| :--- | :--- |
| `translate(buffer, dx, dy)` | Moves the picture inside the same size; what leaves is cut off. |
| `flipH(buffer)`, `flipV(buffer)` | Mirrors it. |
| `rotate90(buffer)` | A quarter turn clockwise; `width` and `height` swap. |
| `scaleInt(buffer, factor)` | Repeats every pixel `factor` times across and down, a whole number from 1. |
| `crop(buffer, x, y, w, h)`, `pad(buffer, left, top, right, bottom)` | Takes a box out, or adds clear margins. |

A fraction is an error that names the argument, never a rounding. Put a transformed buffer in a cell with `ctx.stamp(buffer, x, y)`.

## 7. A tile that repeats

Draw the tile so it meets itself: a detail that crosses the right edge is drawn again one tile width to the left, and the same for the bottom. A cell at `(x, y)` is drawn again at `(x - width, y)`:

<!-- docs:allow-long -->
```ts
import type { PixelContext } from '@diorama/pixel';
export function tuft(ctx: PixelContext, x: number, y: number): void {
  for (const dx of [0, -ctx.width]) ctx.drawMatrix(['.b.', 'bcb'], { b: 'green.2', c: 'green.3' }, x + dx, y);
}
```

Set `data: { kind: 'ground', tileable: true }` on the asset so a game can tell. Export it, then check the join by laying two copies side by side.

## 8. Check your work

```bash
npm run export -- my-game
npm run check -- my-game --strict
```

Look at the sheet zoomed, and at every facing, before you go on to the next asset.
