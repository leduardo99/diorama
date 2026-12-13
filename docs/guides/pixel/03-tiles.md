# Tiles (pixel projects)

**Purpose.** Make a set of tiles that a game places by the neighbours around each cell, and a tile that repeats: the two templates (a blob set of 47 tiles drawn as 20 quarters, a Wang set of 16 edge tiles), the table the atlas carries, the dither that gives a soft step between two shades, and the three checks that hold a set together.

**Reference.** The calls are in [`docs/api/pixel.md`](../../api/pixel.md). The atlas fields are in [the atlas contract](../rig/04-atlas-contract.md#3-clip-data-metadata). The lock a set draws from is described in [01 Presets and palettes](01-presets-and-palettes.md), and the drawing calls in [02 Drawing](02-drawing.md). The code is in `packages/pixel/src/`.

---

## 1. Two templates

A tile set is a sheet that exports `definePixelTileSet({ lock, template, size, ... })`. A tile is square and is never turned or flipped to fit: a rotated tile has its light, its outline and its texture turned with it, so every tile is a drawing of its own place.

| Template | Tiles | The game asks | You draw |
| :--- | :--- | :--- | :--- |
| `blob47` | 47 | which of its 8 neighbours are set | 4 quarters in 5 looks each: 20 small drawings (or 5 with `mirrorOk`) |
| `wang16` | 16 | which of its 4 edges are open | 16 tiles, one for each combination of edges |

Use a blob set for ground, paths and anything with outer and inner corners; use a Wang set for a river, a road or a wall, where only the four edges decide the tile.

## 2. A blob set from quarters

A tile is looked up by the mask of the cells around it. A corner neighbour only matters when both edge neighbours beside it are set, so the 256 combinations of eight neighbours reduce to 47 tiles, the isolated tile (mask 0) among them. Each quarter of such a tile has one of five looks, decided by the three neighbours beside it, so 20 small drawings make all 47 tiles:

| Look | When | The quarter shows |
| :--- | :--- | :--- |
| `inner` | both edge neighbours and the corner are set | solid |
| `notch` | both edge neighbours are set, the corner is not | a small bite at the corner |
| `edgeA` | only the horizontal neighbour (west or east) is set | an edge that runs along the top or bottom |
| `edgeB` | only the vertical neighbour (north or south) is set | an edge that runs along the left or right |
| `outer` | neither edge neighbour is set | the rounded outer corner |

Draw the north west quarter in the five looks, as ASCII matrices (here a quarter is 4 by 4, for a tile of 8; `lock` is the project's style lock, imported from `style.lock.json` in a sheet's source):

<!-- docs:allow-long -->
```ts
import { definePixelTileSet, type StyleSource } from '@diorama/pixel';
export const path = (lock: StyleSource) => definePixelTileSet({
  lock, template: 'blob47', size: 8, mirrorOk: true, legend: { g: 'green.1', d: 'amber.2', r: 'amber.1' },
  quadrants: { nw: { inner: ['dddd', 'dddd', 'dddd', 'dddd'], edgeA: ['gggg', 'rrrr', 'dddd', 'dddd'], edgeB: ['grdd', 'grdd', 'grdd', 'grdd'], outer: ['gggg', 'gggr', 'grdd', 'grdd'], notch: ['grdd', 'rrdd', 'dddd', 'dddd'] } },
});
```

With `mirrorOk: true` the art is symmetric: you draw the north west quarter and the other three are its mirrors. Without it you draw all four quarters (20 drawings). A drawing is an ASCII matrix (the set's `legend` says what each character is) or a function that gets the drawing calls of [02 Drawing](02-drawing.md) over its own small buffer.

The size of a blob tile is even, so its four quarters meet in the middle; an odd size is refused and the error names the nearest even sizes. A set that is easy to join keeps a border of the same depth on every open side, and puts the line between two materials at the same pixel in every tile, so a tile that is open on a side meets its neighbour with no step (section 6).

Two quarters that sit side by side in different tiles must agree along the line where they meet, so give every look the same border depth, put the rim between two materials on the same row or column in `edgeA`, `edgeB`, `outer` and `notch`, and let the check in section 6 find the one that does not.

## 3. A Wang set from edges

A Wang set has one tile for each combination of the four edges (north 1, east 2, south 4, west 8): 16 tiles, in the order of the mask. Every tile that is open on a side shows the same pixels along that side, so a river that leaves one tile arrives in the next at the same pixels:

<!-- docs:allow-long -->
```ts
import { definePixelTileSet, type StyleSource } from '@diorama/pixel';
export const river = (lock: StyleSource) => definePixelTileSet({
  lock, template: 'wang16', size: 8,
  tiles: Object.fromEntries(Array.from({ length: 16 }, (_, mask) => [mask, ({ rect }) => rect(0, 0, 8, 8, mask === 0 ? 'green.1' : 'blue.1')])),
});
```

## 4. What the atlas holds

Both templates write the contract that scenery tiles already have, so a game needs nothing new to read them: `role: 'tile'`, `connect`, `maskBits` and `tiles`, one cell for each tile.

- `connect: 'blob'`, `maskBits: { N: 1, NE: 2, E: 4, SE: 8, S: 16, SW: 32, W: 64, NW: 128 }`. The bit order is Diorama's own, clockwise from north.
- `tiles` lists all 256 raw masks, each with the frame of its reduced mask. A game builds the mask from the eight neighbours and looks the tile up, with no reduction of its own: `tiles.find((tile) => tile.mask === mask).frame`.
- `connect: 'edges'`, `maskBits: { N: 1, E: 2, S: 4, W: 8 }`, `tiles` lists the 16 masks.

A tile is never turned, so a sheet has no rotation field. A game that tints or scales the tile leaves the layout alone.

## 5. The dither

`ctx.dither(region, tokenA, tokenB, level)` paints a region with two shades in an ordered pattern, the one dither of the engine. `region` is a rectangle `{ x, y, w, h }` or a mask buffer, `level` is a whole number from 0 (all `tokenA`) to 16 (all `tokenB`), and 8 is a regular checker.

```ts
import type { PixelContext } from '@diorama/pixel';
export const shallows = (ctx: PixelContext): void => ctx.dither({ x: 0, y: 0, w: 16, h: 4 }, 'blue.1', 'blue.2', 6);
```

The two tokens must be neighbouring steps of one ramp of the lock, so the pattern is a soft step and not a jump; anything else is an error that names the ramp. The pattern follows the coordinates of the drawing, so keep a tile's side a multiple of 4 and the pattern continues from one tile to the next. A float level is an error, and a color or a fraction cannot be written at all.

## 6. The checks

Three checks hold a set together. Each is exact, cites its rule (`npm run rules -- show TL-01`) and reports the cell it found the problem in.

| Rule | A sheet fails when |
| :--- | :--- |
| TL-01 | its data says `tileable: true` and, at some row, the pixel at the left edge and the pixel at the right edge are not both drawn or both clear (and the same for columns): a shape is cut straight along the edge, and the cut shows every time the tile repeats |
| TL-03 | it is a blob or edges set and its table lacks a mask, or points a raw mask at a tile that is not the tile of its reduced mask |
| TL-04 | two tiles that can be laid side by side do not share their facing edge: the pixels along it are not the same material (clear against drawn, or two different ramps) |

Mark a tile that repeats by giving the asset `data: { tileable: true }`. A set made with `definePixelTileSet` has its whole table, so TL-03 only finds a table written by hand; TL-04 finds the edge that does not meet its neighbour, naming both tiles, the edge and the first pixel.
