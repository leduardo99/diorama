# pixel

Status: missing
Decision: superseded
Reason: The pixel direction was removed from Diorama on 2026-12-14 by the maintainer's decision (Diorama makes 2.5D assets only), and no pixel module remains in the repository: `@diorama/pixel`, rig's pixel characters, the pixel backend and the indexed PNG encoder are deleted. The text below is kept as history of what NoctAssetForge had and what was learned from it; it describes code that is gone.

## Evidence

`~/Dev/noct-asset-forge-v2/core/pixel.ts` has 460 lines: a `PixelCanvas` class over a grid of `string | null`, with shape fills, an ordered dither (`BAYER_4X4`), an automatic outline and `fromShape`, which rasterizes a vector shape into the grid. Diorama had no pixel module in the core package. The rewrite is `@diorama/pixel` (plans 02-07 and 02-08), on indexed typed arrays: `Status: missing` above is the state of the diff that was made before it, and the section "The port" below is what was done.

Three defects that must not be ported:

1. **`fromShape` needs `document`.** It draws the shape on an offscreen `<canvas>` and reads it back, and returns an empty canvas when `document` is undefined. A pixel sheet has to render with no browser, so the rasterizer is a pure TypeScript scanline over the polygon, with a threshold and no antialiasing.
2. **The polygon fill is even-odd only and rounds both ends of a span.** `Math.round` on the start and on the end of each span fills both end pixels inclusively, so a shape comes out up to one pixel wider than its geometry, and the winding rule cannot be chosen.
3. **`addOutline` dilates over eight neighbours by default** (`includeDiagonals = true`), which fills every convex corner and makes diagonal outlines thicker than the shape they follow.

What carries over as an idea: ordered dither over one shared matrix (`BAYER_4X4_LEVELS`, in the noise page), an outline pass, and a vector-to-pixel path. The class name `PixelCanvas` must not appear in `packages/` or `apps/`; `tests/engine/no-duplicates.test.ts` fails if it does.

## The port

Ported by rewrite on typed arrays (the `@diorama/pixel` package, deleted since), none of it copied: a pixel is an index into the style lock's palette in a `Uint8Array`, index 0 is clear, and a drawing names a token and whole numbers.

**Taken, as ideas:**

- The ASCII legend: a sprite written as rows of characters with a map from a character to a color (`PixelCanvas.drawMatrix`). It became `drawMatrix(rows, legend, ox, oy)` in the `@diorama/pixel` package (deleted since), with a legend of tokens and a strict check before anything is drawn: a ragged row or a character the legend lacks is an Error that names the row, where the original skipped what it did not know.
- The primitives a pixel artist reaches for: `set`, lines, rectangles, circles and a flood fill, as `set`, `hLine`, `vLine`, `rect`, `rectOutline`, `line`, `ellipse` and `floodFill`, plus `mirrorH`, `mirrorV` and `stamp`. All are integer only: a float is an Error that names the argument, where the original floored it.
- The ordered dither stays in `@diorama/core` (`BAYER_4X4`), defined once; the pixel package has no dither call yet.

**Not taken, each with its reason:**

- `fromShape`: it needs `document` and an offscreen canvas, and antialiases through the browser, so the same source would draw differently on two machines. Diorama's pixel sheets render with no browser; a vector-to-pixel path, if one comes, is a scanline in pure TypeScript with a threshold.
- The inclusive polygon fill: `Math.round` on both ends of each span widens a shape by up to a pixel. A rectangle here covers `[x, x + w)`, so two rectangles of width 4 side by side cover eight columns with no gap and no overlap.
- The 8-neighbour outline: it fills every convex corner and thickens diagonals. An outline is a later plan's rule over the lock's outline mode, not a dilation.
- Colors as strings, `PixelCanvas` itself (the name is refused by `tests/engine/no-duplicates.test.ts`), and `scale` as a canvas operation: the export scales by a whole number when it writes the indexed PNG.
