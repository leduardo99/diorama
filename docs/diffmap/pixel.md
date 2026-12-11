# pixel

Status: missing
Decision: rewrite
Reason: Diorama has no pixel module, and NoctAssetForge's `PixelCanvas` stores colour strings in a grid and needs a browser, so only its idea is taken, rewritten on typed arrays.

## Evidence

`~/Dev/noct-asset-forge-v2/core/pixel.ts` has 460 lines: a `PixelCanvas` class over a grid of `string | null`, with shape fills, an ordered dither (`BAYER_4X4`), an automatic outline and `fromShape`, which rasterizes a vector shape into the grid. Diorama has no pixel module in the core package. The rewrite is plan 02-07, on indexed typed arrays and a pure TypeScript scanline.

Three defects that must not be ported:

1. **`fromShape` needs `document`.** It draws the shape on an offscreen `<canvas>` and reads it back, and returns an empty canvas when `document` is undefined. A pixel sheet has to render with no browser, so the rasterizer is a pure TypeScript scanline over the polygon, with a threshold and no antialiasing.
2. **The polygon fill is even-odd only and rounds both ends of a span.** `Math.round` on the start and on the end of each span fills both end pixels inclusively, so a shape comes out up to one pixel wider than its geometry, and the winding rule cannot be chosen.
3. **`addOutline` dilates over eight neighbours by default** (`includeDiagonals = true`), which fills every convex corner and makes diagonal outlines thicker than the shape they follow.

What carries over as an idea: ordered dither over one shared matrix (`BAYER_4X4_LEVELS`, in the noise page), an outline pass, and a vector-to-pixel path. The class name `PixelCanvas` must not appear in `packages/` or `apps/`; `tests/engine/no-duplicates.test.ts` fails if it does.
