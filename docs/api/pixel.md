# @diorama/pixel - Pixel Art on an Indexed Buffer

> Auto-generated public API reference. Do not edit directly; re-run `npm run docs:api`.

Pixel-art assets with no browser: an indexed buffer where index 0 is clear, the palette of the project's style lock, and drawing calls that take token names and whole numbers (`set`, `rect`, `line`, `ellipse`, `floodFill`, `mirrorH`, `stamp`, `drawMatrix` for ASCII matrices with a legend), so a pixel sheet has no antialiased, semi-transparent or off-palette pixel. `definePixelAsset` declares a sheet and records which tokens and fields of the lock its drawing read.

## Table of Contents

- [Classes & Constructors](#classes--constructors)
  - [`IndexedBuffer`](#indexedbuffer)
- [Functions & Operations](#functions--operations)
  - [`MAX_BUFFER_SIDE`](#max_buffer_side)
  - [`MAX_PALETTE_COLORS`](#max_palette_colors)
  - [`WHOLE_PALETTE`](#whole_palette)
  - [`paletteOf`](#paletteof)
  - [`snapToPalette`](#snaptopalette)
  - [`tokenPath`](#tokenpath)
  - [`MAX_COORDINATE`](#max_coordinate)
  - [`createDrawing`](#createdrawing)
  - [`fillContours`](#fillcontours)
  - [`MAX_CONTOUR_POINTS`](#max_contour_points)
  - [`CORNER_ARM`](#corner_arm)
  - [`isDoublePixel`](#isdoublepixel)
  - [`outline`](#outline)
  - [`DIRECTIONS_8`](#directions_8)
  - [`lightStep`](#lightstep)
  - [`shadeByNormal`](#shadebynormal)
  - [`crop`](#crop)
  - [`flipH`](#fliph)
  - [`flipV`](#flipv)
  - [`pad`](#pad)
  - [`rotate90`](#rotate90)
  - [`scaleInt`](#scaleint)
  - [`translate`](#translate)
  - [`clipData`](#clipdata)
  - [`layoutClips`](#layoutclips)
  - [`definePixelAsset`](#definepixelasset)
  - [`isPixelAsset`](#ispixelasset)
  - [`BLOB_BITS`](#blob_bits)
  - [`BLOB_MASKS`](#blob_masks)
  - [`EDGE_BITS`](#edge_bits)
  - [`QUADRANTS`](#quadrants)
  - [`QUADRANT_STATES`](#quadrant_states)
  - [`composeBlob`](#composeblob)
  - [`quadrantState`](#quadrantstate)
  - [`reduceBlob`](#reduceblob)
  - [`wangMasks`](#wangmasks)
  - [`definePixelTileSet`](#definepixeltileset)
  - [`DITHER_LEVELS`](#dither_levels)
  - [`dither`](#dither)
  - [`pixelDirection`](#pixeldirection)
  - [`binaryAlpha`](#binaryalpha)
  - [`colorBudget`](#colorbudget)
  - [`doubles`](#doubles)
  - [`integerGrid`](#integergrid)
  - [`jitter`](#jitter)
  - [`loopClosure`](#loopclosure)
  - [`transitionEnds`](#transitionends)
  - [`clipsOf`](#clipsof)
  - [`stillOf`](#stillof)
  - [`badRampSteps`](#badrampsteps)
  - [`nearDuplicateFindings`](#nearduplicatefindings)
  - [`nearDuplicates`](#nearduplicates)
  - [`nearPairs`](#nearpairs)
  - [`orphans`](#orphans)
  - [`outlineLight`](#outlinelight)
  - [`outlineThickness`](#outlinethickness)
  - [`paletteClosure`](#paletteclosure)
  - [`pixelChecks`](#pixelchecks)
  - [`protrusions`](#protrusions)
  - [`rampOrder`](#ramporder)
  - [`rampOrderFindings`](#ramporderfindings)
  - [`THRESHOLDS`](#thresholds)
  - [`coverageOf`](#coverageof)
  - [`mismatchesOf`](#mismatchesof)
  - [`sameMaterial`](#samematerial)
  - [`seamsOf`](#seamsof)
  - [`CLEAR`](#clear)
  - [`tokensOfLock`](#tokensoflock)
  - [`tileCoverage`](#tilecoverage)
  - [`tileEdges`](#tileedges)
  - [`tileWrap`](#tilewrap)
  - [`REVIEW_KINDS`](#review_kinds)
  - [`cropPicture`](#croppicture)
  - [`enlarged`](#enlarged)
  - [`extremes`](#extremes)
  - [`filmstrip`](#filmstrip)
  - [`flipped`](#flipped)
  - [`gray`](#gray)
  - [`layColumn`](#laycolumn)
  - [`layRow`](#layrow)
  - [`lumaOf`](#lumaof)
  - [`middleGray`](#middlegray)
  - [`oneToOne`](#onetoone)
  - [`onBackground`](#onbackground)
  - [`onionSkin`](#onionskin)
  - [`pictureOf`](#pictureof)
  - [`shrunk`](#shrunk)
  - [`sideBySide`](#sidebyside)
  - [`silhouette`](#silhouette)
  - [`unify`](#unify)
- [Types & Interfaces](#types--interfaces)
  - [`Palette`](#palette)
  - [`PaletteSource`](#palettesource)
  - [`ReadRecorder`](#readrecorder)
  - [`Drawing`](#drawing)
  - [`Contour`](#contour)
  - [`ContourPoint`](#contourpoint)
  - [`FillRule`](#fillrule)
  - [`OutlineRule`](#outlinerule)
  - [`Direction8`](#direction8)
  - [`LightSource`](#lightsource)
  - [`Normal`](#normal)
  - [`NormalAt`](#normalat)
  - [`ShadeRegion`](#shaderegion)
  - [`PixelCellPlan`](#pixelcellplan)
  - [`PixelClipEvent`](#pixelclipevent)
  - [`PixelClipFrame`](#pixelclipframe)
  - [`PixelClipInput`](#pixelclipinput)
  - [`PixelClipLayout`](#pixelcliplayout)
  - [`PixelOffset`](#pixeloffset)
  - [`PixelAsset`](#pixelasset)
  - [`PixelAssetInput`](#pixelassetinput)
  - [`PixelContext`](#pixelcontext)
  - [`PixelStyle`](#pixelstyle)
  - [`StyleSource`](#stylesource)
  - [`TokenName`](#tokenname)
  - [`Quadrant`](#quadrant)
  - [`QuadrantBuffers`](#quadrantbuffers)
  - [`QuadrantState`](#quadrantstate)
  - [`BlobTileSetInput`](#blobtilesetinput)
  - [`QuarterDrawings`](#quarterdrawings)
  - [`TileContext`](#tilecontext)
  - [`TileDrawing`](#tiledrawing)
  - [`TileSetInput`](#tilesetinput)
  - [`WangTileSetInput`](#wangtilesetinput)
  - [`DitherRegion`](#ditherregion)
  - [`CellGrid`](#cellgrid)
  - [`ClipView`](#clipview)
  - [`EdgeMismatch`](#edgemismatch)
  - [`NearPair`](#nearpair)
  - [`RampStep`](#rampstep)
  - [`Picture`](#picture)
  - [`ReviewKind`](#reviewkind)
  - [`Rgb`](#rgb)

---

## Classes & Constructors

### `IndexedBuffer`

A width by height grid of palette indices; index 0 is transparent.

**Constructor:**
```ts
new IndexedBuffer(width: number, height: number): IndexedBuffer
```

**Properties:**

- `width: number`
- `height: number`
- `data: Uint8Array<ArrayBufferLike>` — The indices, row after row: `data[y * width + x]`.

**Instance Methods:**

- `.contains(x: number, y: number): boolean`
  Whether the pixel is inside the buffer.
- `.get(x: number, y: number): number`
  The index at a pixel; 0 (transparent) outside the buffer.
- `.set(x: number, y: number, index: number): void`
  Sets a pixel to an index from 0 to 255; a pixel outside the buffer is clipped (left out), as drawing past an edge is.

---

## Functions & Operations

### `MAX_BUFFER_SIDE`

The largest width or height of a buffer, in pixels: a pixel sheet is small, and a typo should not ask for gigabytes.

```ts
const MAX_BUFFER_SIDE: 8192
```

---

### `MAX_PALETTE_COLORS`

The most colors a pixel palette holds: index 0 is transparent and indices are one byte.

```ts
const MAX_PALETTE_COLORS: 255
```

---

### `WHOLE_PALETTE`

The read-set path of the whole palette: every token, in the order the lock declares them.

```ts
const WHOLE_PALETTE: "palette.tokens"
```

---

### `paletteOf`

The palette of a style lock. Throws when the lock has no token, more than 255, or a value that is not `#rrggbb`: the lock
schema refuses the first two before any drawing (`direction: pixel`), and this repeats it for a lock that skipped the schema.

```ts
function paletteOf(lock: PaletteSource, record?: ReadRecorder | undefined): Palette
```

---

### `snapToPalette`

The index of the token nearest to a color (the distance is OKLab's, `oklabDistance` of `@diorama/core/color`), or 0 for a
color that is mostly transparent (alpha below 128). A color exactly halfway between two tokens, or one that two tokens share,
goes to the token the lock declares first, so the answer never depends on a sort that is not stable.

```ts
function snapToPalette(palette: Palette, r: number, g: number, b: number, a?: number): number
```

---

### `tokenPath`

The read-set path of one token.

```ts
function tokenPath(token: string): string
```

---

### `MAX_COORDINATE`

Coordinates and sizes beyond this are refused: they are a typo, and a line that long would not end.

```ts
const MAX_COORDINATE: number
```

---

### `createDrawing`

The drawing calls of a buffer, painting with the tokens of a palette.

```ts
function createDrawing<T extends string = string>(buffer: IndexedBuffer, palette: Palette): Drawing<T>
```

---

### `fillContours`

Fills the inside of the contours with a palette index. A contour with fewer than 3 points draws nothing; a point that is not a
finite number is an Error that says which. Spans are clipped to the buffer, so the work is bounded by its rows times the crossings.
Where two calls draw the same pixel, the later one wins, as with every drawing call.

```ts
function fillContours(buffer: IndexedBuffer, contours: readonly Contour[], rule: FillRule, index: number): void
```

---

### `MAX_CONTOUR_POINTS`

The most points all contours of one call may hold: more is a loop that names points without end.

```ts
const MAX_CONTOUR_POINTS: 100000
```

---

### `CORNER_ARM`

How many pixels each arm of an elbow runs straight before it is a real corner and not a double. The corner of a rectangle drawn by
hand has long arms and is kept; the one-step bends of a staircase have arms of one pixel. 2 is an assumption, calibrated on the fixtures.

```ts
const CORNER_ARM: 2
```

---

### `isDoublePixel`

Whether the pixel at `(x, y)` is a double (PX-06): an L-shaped elbow of a one pixel line. `isLine` says which palette indices belong to
the line, for example `(index) => index === outlineIndex`. A pixel outside the buffer, or one that is not the line, is not a double.
A corner whose arms both run straight for `CORNER_ARM` pixels is a real corner, not a double.

```ts
function isDoublePixel(buffer: IndexedBuffer, x: number, y: number, isLine: (index: number) => boolean): boolean
```

---

### `outline`

Draws the lock's outline around the silhouette of `buffer`, in place, and returns the buffer. The silhouette is every pixel that is
not clear; the line goes on the clear pixels beside it. `none` changes nothing. `selective` needs the light.

Selective colors each line pixel from the fill it touches: the fill's step in its ramp, one step lighter where the line faces the
light, one step darker where it faces across or away from it. Where that would be the fill's own color (the fill is at the end of
its ramp) or the fill is in no ramp, the line takes the `color` of the rule, so it never vanishes into the fill; a fill in no ramp
with no `color` is an Error. Mirror a finished cell and run the pass again with the mirrored light, never
mirror the line: the lit side would land on the wrong edge.

```ts
function outline(buffer: IndexedBuffer, rule: OutlineRule, light?: LightSource | undefined): IndexedBuffer
```

---

### `DIRECTIONS_8`

The direction names, clockwise from north.

```ts
const DIRECTIONS_8: readonly Direction8[]
```

---

### `lightStep`

The step `[dx, dy]` toward the light, each -1, 0 or 1. A vector is reduced to the nearest of the eight by integer comparison of its
x and y: a component under two fifths of the other (about 22 degrees) counts as zero, and a tie goes to the axis. A vector with no
x and no y points straight at the viewer and has no side, so it is an Error that asks for a direction.

```ts
function lightStep(light: LightSource | undefined): readonly [number, number]
```

---

### `shadeByNormal`

Repaints the pixels of `region` that are not clear with a step of `ramp` (palette indices, dark to light): the more a pixel's
normal faces the light, the lighter its step, and one that faces across or away from it takes the darkest. The light is one of
eight directions, a vector reduced to the nearest. The clear pixels are left as they are, so draw the shape first and shade it.

```ts
function shadeByNormal(buffer: IndexedBuffer, region: ShadeRegion, normal: NormalAt, ramp: readonly number[], light: LightSource | undefined): void
```

---

### `crop`

The part of the picture in the box `[x, x + w)` by `[y, y + h)`, which must lie inside it; the indices are kept.

```ts
function crop(source: IndexedBuffer, x: number, y: number, w: number, h: number): IndexedBuffer
```

---

### `flipH`

The picture flipped left to right.

```ts
function flipH(source: IndexedBuffer): IndexedBuffer
```

---

### `flipV`

The picture flipped top to bottom.

```ts
function flipV(source: IndexedBuffer): IndexedBuffer
```

---

### `pad`

The picture with clear margins of `left`, `top`, `right` and `bottom` pixels (0 or more); `top` follows `left`, `right` follows `left` and `bottom` follows `top` when left out.

```ts
function pad(source: IndexedBuffer, left: number, top?: number, right?: number, bottom?: number): IndexedBuffer
```

---

### `rotate90`

The picture turned a quarter turn clockwise: a buffer of `width` by `height` becomes one of `height` by `width`.

```ts
function rotate90(source: IndexedBuffer): IndexedBuffer
```

---

### `scaleInt`

Every pixel repeated `factor` times across and down, a whole number from 1: a 2x2 picture at 3 is 6x6 with each pixel a 3x3 block.

```ts
function scaleInt(source: IndexedBuffer, factor: number): IndexedBuffer
```

---

### `translate`

Moves the picture by `(dx, dy)` whole pixels, same size: what leaves the buffer is cut off and what enters is clear.

```ts
function translate(source: IndexedBuffer, dx: number, dy: number): IndexedBuffer
```

---

### `clipData`

The part of `meta.data` the clips write: the states, the clips as the scenery pieces write them, and the offsets by clip name. Empty when there is nothing to say.

```ts
function clipData(clips: Readonly<Record<string, PixelClipInput>>, states: readonly string[]): Record<string, unknown>
```

---

### `layoutClips`

Checks the clips and the names of the states, and lays the strip out. An Error names the clip and the field it is about, because the
declaration is written by an agent and read back as one message.

```ts
function layoutClips(clips: Readonly<Record<string, PixelClipInput>>, states: readonly string[]): PixelClipLayout
```

---

### `definePixelAsset`

Declares a pixel asset: its cell, frames, directions, pivot and the `render` that draws a cell from the lock's tokens.

```ts
function definePixelAsset<const L extends StyleSource>(input: PixelAssetInput<L>): PixelAsset
```

---

### `isPixelAsset`

Whether a value is a pixel asset (what a sheet's default export has to be for the pixel backend).

```ts
function isPixelAsset(value: unknown): value is PixelAsset
```

---

### `BLOB_BITS`

The bits of a blob mask, clockwise from north. The atlas writes them as `maskBits`.

```ts
const BLOB_BITS: { readonly N: 1; readonly NE: 2; readonly E: 4; readonly SE: 8; readonly S: 16; readonly SW: 32; readonly W: 64; readonly NW: 128; }
```

---

### `BLOB_MASKS`

The 47 distinct reduced masks, in ascending order: the tiles of a blob set, frame `i` being `BLOB_MASKS[i]`.

```ts
const BLOB_MASKS: readonly number[]
```

---

### `EDGE_BITS`

The bits of an edge mask, the ones `masksOf('edges')` and the scenery walls use: north, east, south, west.

```ts
const EDGE_BITS: { readonly N: 1; readonly E: 2; readonly S: 4; readonly W: 8; }
```

---

### `QUADRANTS`

The quarters in the order a tile is composed.

```ts
const QUADRANTS: readonly Quadrant[]
```

---

### `QUADRANT_STATES`

The looks in the order a set lists them.

```ts
const QUADRANT_STATES: readonly QuadrantState[]
```

---

### `composeBlob`

Assembles the 47 blob tiles from the twenty quarters: each tile copies, for each of its four quarters, the drawing of the look its
mask selects (never rotated, never flipped: a quarter is a drawing of its own place). `size` is the tile's side and must be even,
so the four quarters meet at the middle; every buffer is `size / 2` square. The tiles are keyed by reduced mask.

```ts
function composeBlob(size: number, quadrants: Readonly<Record<Quadrant, Readonly<Record<QuadrantState, IndexedBuffer>>>>): Map<...>
```

---

### `quadrantState`

The look of one quarter of the tile for a blob mask (reduced or not: a corner that does not count is not read).

```ts
function quadrantState(mask: number, quadrant: Quadrant): QuadrantState
```

---

### `reduceBlob`

The blob mask with every corner bit that does not matter cleared: a corner neighbour counts only when both edge neighbours beside
it are set (a diagonal neighbour changes nothing about a tile that is open to neither of its sides). Every one of the 256 masks
reduces to one of 47.

```ts
function reduceBlob(mask: number): number
```

---

### `wangMasks`

The 16 edge masks of a Wang set in the order `masksOf('edges')` of the scenery uses: 0 to 15.

```ts
function wangMasks(): number[]
```

---

### `definePixelTileSet`

Declares a tile set (see the file's header).

```ts
function definePixelTileSet<const L extends StyleSource>(input: TileSetInput<L>): PixelAsset
```

---

### `DITHER_LEVELS`

The highest level: every pixel of the region takes the second token.

```ts
const DITHER_LEVELS: 16
```

---

### `dither`

Paints `region` of `buffer` with `tokenA` and `tokenB` in the ordered pattern of `level` (see the file's header). The two tokens must be
adjacent steps of one ramp of `ramps` (the lock's `palette.ramps`): anything else, a level that is not a whole number from 0 to 16, or
a mask of another size is an Error that says what to change, and nothing is drawn. A region that reaches past the buffer is clipped.

```ts
function dither(buffer: IndexedBuffer, palette: Palette, ramps: Readonly<Record<string, readonly string[]>>, region: DitherRegion, tokenA: string, tokenB: string, level: number): void
```

---

### `pixelDirection`

The pixel art direction.

```ts
const pixelDirection: ArtDirection
```

---

### `binaryAlpha`

PX-03: no pixel of a pixel sheet is partly transparent. A sheet whose pixel bytes are not RGBA has no alpha to read.

```ts
const binaryAlpha: Check
```

---

### `colorBudget`

PX-02: every cell of a pixel sheet stays within the lock's color budget. Image sheets (no palette indices) have nothing to count.

```ts
const colorBudget: Check
```

---

### `doubles`

PX-06: no cell has a double in its outline.

```ts
const doubles: Check
```

---

### `integerGrid`

PX-04: the sheet is written at a whole-number scale and each art pixel is one uniform block of it.

```ts
const integerGrid: Check
```

---

### `jitter`

AN-03: between consecutive frames, a shift of the drawn part is the one the offsets declare.

```ts
const jitter: Check
```

---

### `loopClosure`

AN-01: no looping clip closes with a bigger step than its own biggest.

```ts
const loopClosure: Check
```

---

### `transitionEnds`

AN-02: every transition begins on its `from` still and ends on its `to` still.

```ts
const transitionEnds: Check
```

---

### `clipsOf`

The clips of an atlas: each name of `data.clips` that `meta.animations` plays.

```ts
function clipsOf(atlas: unknown): ClipView[]
```

---

### `stillOf`

The column of a still state: the one cell `meta.animations` gives its name, or null when there is none.

```ts
function stillOf(atlas: unknown, state: string): number | null
```

---

### `badRampSteps`

The first bad step of each ramp of a lock, in the order the lock lists them: a gain at or below `minGain` (the threshold of CL-02 unless a test asks for another) is bad.

```ts
function badRampSteps(lock: unknown, minGain?: number): RampStep[]
```

---

### `nearDuplicateFindings`

The findings of CL-04 on a lock: one per pair of tokens too close to tell apart.

```ts
function nearDuplicateFindings(lock: unknown): Finding[]
```

---

### `nearDuplicates`

CL-04: no two tokens of the lock are too close to tell apart. Judges the lock, once per project.

```ts
const nearDuplicates: Check
```

---

### `nearPairs`

Every pair of tokens of a lock closer than `limit` (the threshold of CL-04 unless a test asks for another), first token first, in lock order. A pair at the limit is not near.

```ts
function nearPairs(lock: unknown, limit?: number): NearPair[]
```

---

### `orphans`

PX-05: no cell holds a lone pixel that is not a highlight.

```ts
const orphans: Check
```

---

### `outlineLight`

OL-02: in selective mode, no cell has an outline that leans away from the light.

```ts
const outlineLight: Check
```

---

### `outlineThickness`

OL-01: no cell has an outline thicker than one pixel.

```ts
const outlineThickness: Check
```

---

### `paletteClosure`

PX-01: every opaque pixel of a pixel sheet is a color of the lock's palette.

```ts
const paletteClosure: Check
```

---

### `pixelChecks`

Every check of the pixel direction, in the order they run. The lock checks run once per project, the sheet checks on each sheet.

```ts
const pixelChecks: Check[]
```

---

### `protrusions`

PX-10: no cell has a protrusion one pixel wide and long.

```ts
const protrusions: Check
```

---

### `rampOrder`

CL-02: every ramp of the lock gets lighter at every step. Judges the lock, once per project.

```ts
const rampOrder: Check
```

---

### `rampOrderFindings`

The findings of CL-02 on a lock: one per ramp with a step that does not get lighter.

```ts
function rampOrderFindings(lock: unknown): Finding[]
```

---

### `THRESHOLDS`

The numbers the exact checks hold a sheet or a lock to (CHK-01, T-02-32): one table, so a number is written once in code. Each is the
`threshold` of its rule file (`rules/<ID>.json`); `tests/engine/pixel-checks.test.ts` reads the rules and fails when the two differ, so
a check cannot drift from the rule it cites. This package imports nothing from disk, which is why the table is here and the rule is
pinned to it by a test and not the other way round.

Most of these are Diorama's own choice, not a number a source states; the rule file says so in its `why`.

```ts
const THRESHOLDS: { readonly 'PX-05': 2; readonly 'PX-06': 0; readonly 'PX-10': 2; readonly 'CL-02': 0.000001; readonly 'CL-04': 0.02; readonly 'OL-01': 1; readonly 'OL-02': 0; readonly 'TL-01': 0; readonly 'TL-03': 0; readonly 'AN-01': 0; readonly 'AN-02': 0; readonly 'AN-03': 0; readonly 'TL-04': 0; }
```

---

### `coverageOf`

The masks a table lacks, and (for a blob set) the masks it points at a tile that is not the tile of the reduced mask.

```ts
function coverageOf(connect: "blob" | "edges", frames: Map<number, number>): { missing: number[]; wrong: number[]; }
```

---

### `mismatchesOf`

The joins that do not match among the tiles of a set, by the first tile of each join, in the order the pairs of masks are tried.

```ts
function mismatchesOf(connect: Connect, frames: Map<number, number>, gridOfFrame: (frame: number) => CellGrid | undefined, same: (a: number, b: number) => boolean): EdgeMismatch[]
```

---

### `sameMaterial`

Which pixels are the same material: two clear pixels, two drawn pixels of one color, or two drawn pixels whose tokens are steps of the same
ramp of the lock (a dither between two steps, a speck of the next shade). A drawn pixel against a clear one, or against a color of
another ramp, is not. A color that is on no ramp is a material of its own.

```ts
function sameMaterial(lock: unknown): (a: number, b: number) => boolean
```

---

### `seamsOf`

The rows where the two side columns disagree on opacity, then the columns where the top and bottom rows do, as the pixel to point at on the first side.

```ts
function seamsOf(grid: CellGrid): { rows: number[]; columns: number[]; }
```

---

### `CLEAR`

What a grid says of a clear pixel.

```ts
const CLEAR: -1
```

---

### `tokensOfLock`

The token names and colors of a lock, in the order the lock declares them; a token that is not `#rrggbb` is left out.

```ts
function tokensOfLock(lock: unknown): Map<string, number>
```

---

### `tileCoverage`

TL-03: the tile table of a blob or edges set answers every mask.

```ts
const tileCoverage: Check
```

---

### `tileEdges`

TL-04: every join of two tiles of a set matches.

```ts
const tileEdges: Check
```

---

### `tileWrap`

TL-01: no cell of a tileable sheet has a seam.

```ts
const tileWrap: Check
```

---

### `REVIEW_KINDS`

The seven review images, in the order the command writes them. The rule schema lists the same names (`@diorama/schema`, `REVIEW_KINDS`).

```ts
const REVIEW_KINDS: readonly ["gray", "silhouette", "flipped", "one-to-one", "side-by-side", "filmstrip", "onion-skin"]
```

---

### `cropPicture`

The part of the picture inside the box `[x, x + w)` by `[y, y + h)`.

```ts
function cropPicture(picture: Picture, x: number, y: number, w: number, h: number): Picture
```

---

### `enlarged`

The picture with every pixel `factor` times as big (a whole number from 1): the same art, easier to see.

```ts
function enlarged(picture: Picture, factor: number): Picture
```

---

### `extremes`

The darkest and the lightest of some colors by `lumaOf`, the first of equals winning: the two tokens the silhouette and the onion skin are drawn with.

```ts
function extremes(colors: readonly Rgb[]): { dark: Rgb; light: Rgb; }
```

---

### `filmstrip`

The frames of a clip in one row, `gap` apart, in the order given: the motion as a strip, to be read left to right.

```ts
function filmstrip(cells: readonly Picture[], gap: number): Picture
```

---

### `flipped`

The picture mirrored left to right.

```ts
function flipped(picture: Picture): Picture
```

---

### `gray`

The same picture with every color replaced by its gray (`lumaOf`): the value test. The indices do not change, so two tokens of one value become one look.

```ts
function gray(picture: Picture): Picture
```

---

### `layColumn`

Pictures laid in one column, `gap` clear pixels apart, their left edges on one line.

```ts
function layColumn(pictures: readonly Picture[], gap: number): Picture
```

---

### `layRow`

Pictures laid in one row, `gap` clear pixels apart, their bottoms on one line (what stands on the ground stands on the same ground).

```ts
function layRow(pictures: readonly Picture[], gap: number): Picture
```

---

### `lumaOf`

How light a color is, a whole number from 0 to 255: weights of 299, 587 and 114 per mille, rounded half up, with no float color math.

```ts
function lumaOf(color: Rgb): number
```

---

### `middleGray`

The gray of the middle between the darkest and the lightest of some colors: the flat background the review images sit on.

```ts
function middleGray(colors: readonly Rgb[]): Rgb
```

---

### `oneToOne`

The picture exactly as it is, in a new buffer: the look at its own size, one art pixel for one pixel of the image, with no enlargement.

```ts
function oneToOne(picture: Picture): Picture
```

---

### `onBackground`

The picture with its clear pixels filled with `color`: every review image is shown on one flat ground, so nothing depends on the viewer's own background.

```ts
function onBackground(picture: Picture, color: Rgb): Picture
```

---

### `onionSkin`

Frame `current` with its neighbours behind it: every drawn pixel of `before` in the `tints.before` color, then every drawn pixel of `after` in the
`tints.after` color, then `current` in its own colors on top. Where the three overlap the motion is slow, where the ghosts part it is fast; an even
step reads as ghosts of one distance on both sides. Either neighbour may be absent (the first frame of a clip that does not loop has no `before`).
The three must be the same size.

```ts
function onionSkin(before: Picture | null, current: Picture, after: Picture | null, tints: { before: Rgb; after: Rgb; }): Picture
```

---

### `pictureOf`

A picture of a buffer and its colors; an index with no color, or a color that is not three bytes, is an Error that says which.

```ts
function pictureOf(buffer: IndexedBuffer, colors: readonly Rgb[]): Picture
```

---

### `shrunk`

The picture with each block of `factor` by `factor` pixels replaced by its first pixel: the inverse of an enlargement. The size must be a multiple of `factor`.

```ts
function shrunk(picture: Picture, factor: number): Picture
```

---

### `sideBySide`

Two pictures next to each other, `gap` apart: a piece against the piece it must belong with.

```ts
function sideBySide(a: Picture, b: Picture, gap: number): Picture
```

---

### `silhouette`

Every drawn pixel in one color, `ink`: the shape alone.

```ts
function silhouette(picture: Picture, ink: Rgb): Picture
```

---

### `unify`

The pictures on one list of colors, so they can share a canvas. The first picture's indices stay as they are; a color of a later one that the list does
not have yet is added after them, in the order it is first met. More than 255 colors in all is an Error.

```ts
function unify(pictures: readonly Picture[]): Picture[]
```

---

## Types & Interfaces

### `Palette`

A project's palette: its token names in lock order, and each token's color. Asking for a token (`index`) records that token as
read; asking for the lists (`names`, `rgb`, `size`) records the whole palette, because what they hold depends on every token.

```ts
interface Palette {
  /** The token names in the order the lock declares them: index `i + 1` is `names[i]`. Reading it reads the whole palette. */
  names: readonly string[];
  /** The red, green and blue bytes of each token, in the same order. Reading it reads the whole palette. */
  rgb: readonly (readonly [number, number, number])[];
  /** How many tokens there are. Reading it reads the whole palette. */
  size: number;
  /** Whether the lock has a token of this name. */
  has(token: string): boolean;
  /** The index (1 for the first token) of a token; throws `style lock: no token "<name>"` with the closest names when there is none. */
  index(token: string): number;
  /** The name of the token at an index from 1 to `size`. */
  nameOf(index: number): string;
}
```

### `PaletteSource`

What a palette needs of a style lock: a JSON import of `style.lock.json` fits it, and keeps its token names for the types.

```ts
interface PaletteSource {
  palette: { tokens: Record<string, string>; };
}
```

### `ReadRecorder`

Where a render writes down what it reads of the style lock (LOCK-03, D-38): called with a dotted path such as `palette.tokens.skin.2`
(the token `skin.2`, whose name has a dot of its own) or `palette.tokens` (the whole palette, in lock order).

```ts
type ReadRecorder = (path: string) => void
```

### `Drawing`

The drawing calls bound to one buffer and its palette. `T` is the union of token names a lock has (a string when it is not known).

```ts
interface Drawing<T extends string = string> {
  /** Sets one pixel to a token's color. */
  set(x: number, y: number, token: T): void;
  /** A horizontal run of `length` pixels from `(x, y)` to the right. */
  hLine(x: number, y: number, length: number, token: T): void;
  /** A vertical run of `length` pixels from `(x, y)` downward. */
  vLine(x: number, y: number, length: number, token: T): void;
  /** A filled rectangle of `w` by `h` pixels with its top left corner at `(x, y)`. */
  rect(x: number, y: number, w: number, h: number, token: T): void;
  /** The one-pixel outline of a rectangle of `w` by `h` pixels, inside the same box `rect` fills. */
  rectOutline(x: number, y: number, w: number, h: number, token: T): void;
  /** A straight line from `(x0, y0)` to `(x1, y1)`, both ends included (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number, token: T): void;
  /** The ellipse inscribed in the box `[x, x + w)` by `[y, y + h)`, by the integer midpoint method: its outline, or all of it when `fill` is true. A side of 1 is a line, 1 by 1 is one pixel. `w` and `h` are at most 8192. */
  ellipse(x: number, y: number, w: number, h: number, token: T, fill?: boolean | undefined): void;
  /** Recolors the region of pixels around `(x, y)` that share its index, 4-connected (up, down, left, right, never diagonal). It uses an explicit stack, so a large region cannot overflow the call stack, and gives the same result on every run. A seed outside the buffer, or one that already has the token's color, changes nothing. */
  floodFill(x: number, y: number, token: T): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` left to right; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorH(x?: number | undefined, y?: number | undefined, w?: number | undefined, h?: number | undefined): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` top to bottom; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorV(x?: number | undefined, y?: number | undefined, w?: number | undefined, h?: number | undefined): void;
  /** Copies `source` onto the buffer with its top left corner at `(x, y)`: index 0 (clear) is skipped, so what is under it stays; clipped at the edges. */
  stamp(source: IndexedBuffer, x: number, y: number): void;
  /** Fills closed outlines by scanline (D-09 path 3, packages/pixel/src/raster.ts): a pixel is filled if its centre is inside under `rule`, with no antialiasing, so a silhouette from a shape's points becomes clean pixels. `contours` are lists of `{ x, y }` points in buffer pixels, for example `shape.regions.map((region) => region.outer)`; with `nonzero` a hole is a contour of opposite winding. */
  fillContours(contours: readonly Contour[], rule: FillRule, token: T): void;
  /** Draws an ASCII matrix: one string per row, each character a pixel, `legend` mapping a character to a token. `.` is clear unless the legend gives it a token. Rows of different lengths, or a character the legend lacks, are an Error that names the row and the character; an empty matrix draws nothing. The top left of the matrix is at `(ox, oy)`, default `(0, 0)`. */
  drawMatrix(rows: readonly string[], legend: Readonly<Record<string, T>>, ox?: number | undefined, oy?: number | undefined): void;
}
```

### `Contour`

A closed outline: the last point joins the first. Fewer than 3 points enclose nothing and are skipped.

```ts
type Contour = readonly ContourPoint[]
```

### `ContourPoint`

A point of a contour, in pixels: the top left of the buffer is (0, 0), a pixel's centre is at `+ 0.5`.

```ts
interface ContourPoint {
  x: number;
  y: number;
}
```

### `FillRule`

How a point is told inside from outside: `nonzero` counts windings (a ring needs a hole of opposite winding), `evenodd` counts crossings.

```ts
type FillRule = "nonzero" | "evenodd"
```

### `OutlineRule`

An outline rule in palette indices: what `outline.mode` and `outline.token` of the lock come to once the tokens are looked up.

```ts
interface OutlineRule {
  /** `none` draws nothing, `single` colors the line with `color`, `selective` colors it by the side of the light. */
  mode: "none" | "single" | "selective";
  /** The palette index of the line: the one color of `single`, and what `selective` uses for a fill that is in no ramp. */
  color?: number;
  /** The lock's ramps as palette indices, each from dark to light: what `selective` steps along. */
  ramps?: readonly (readonly number[])[];
}
```

### `Direction8`

The eight directions a light can come from.

```ts
type Direction8 = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw"
```

### `LightSource`

What the lock's `light` holds: `direction` (one of eight) or `vector` (x to the right, y down the screen, z up, pointing toward
the light). A JSON import of `style.lock.json` fits it.

```ts
interface LightSource {
  direction?: string;
  vector?: readonly number[];
}
```

### `Normal`

The way a surface faces: x to the right, y down the screen, z toward the viewer. Only its direction counts, not its length.

```ts
interface Normal {
  x: number;
  y: number;
  z: number;
}
```

### `NormalAt`

What gives the normal of the pixel at `(x, y)` in buffer coordinates, for example the normal of a sphere or of a flat top face.

```ts
type NormalAt = (x: number, y: number) => Normal
```

### `ShadeRegion`

A box of the buffer: `[x, x + w)` by `[y, y + h)`. The part outside the buffer is left out.

```ts
interface ShadeRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}
```

### `PixelCellPlan`

What one cell of the sheet's strip is.

```ts
type PixelCellPlan = { kind: "state"; name: string; } | { kind: "clip"; name: string; frame: number; }
```

### `PixelClipEvent`

A named moment of a clip, on a frame of the clip (0-based): the shape the atlas uses for events.

```ts
interface PixelClipEvent {
  frame: number;
  name: string;
}
```

### `PixelClipFrame`

What `render` is told when it draws a frame of a clip: the clip, the frame of it and the fraction of it (`frame / frames`).

```ts
interface PixelClipFrame {
  name: string;
  frame: number;
  frames: number;
  t: number;
}
```

### `PixelClipInput`

What a clip is declared with.

```ts
interface PixelClipInput {
  /** How many frames the clip draws, a whole number from 1. */
  frames: number;
  /** The clip repeats from its last frame back to its first (AN-01 holds the last step back to the biggest step inside the clip). Default false. */
  loop?: boolean;
  /** The playback speed of this clip, in frames per second; defaults to the asset's. */
  fps?: number;
  /** How many ticks each frame stays, one whole number from 1 for each frame: `[2, 1, 1, 2]` shows the first and last frame twice as long. */
  holds?: readonly number[];
  /** The whole-pixel shift of each frame, one for each frame, from the drawing as the clip draws it. Default none. */
  offsets?: readonly PixelOffset[];
  /** Named moments of the clip, each on one of its frames. */
  events?: readonly PixelClipEvent[];
  /** A transition: the still state the first frame of the clip is. */
  from?: string;
  /** A transition: the still state the last frame of the clip is. */
  to?: string;
}
```

### `PixelClipLayout`

The strip of a sheet: what each cell is, and the cells each name covers (`animations`, holds written as repeated indices).

```ts
interface PixelClipLayout {
  cells: PixelCellPlan[];
  animations: Record<string, number[]>;
}
```

### `PixelOffset`

A whole-pixel shift of one frame.

```ts
interface PixelOffset {
  x: number;
  y: number;
}
```

### `PixelAsset`

A pixel asset as `definePixelAsset` returns it and the pixel backend reads it.

```ts
interface PixelAsset {
  /** Tells a pixel asset from the asset of another backend. */
  kind: "pixel";
  id?: string;
  name?: string;
  width: number;
  height: number;
  frames: number;
  fps?: number;
  animations?: Record<string, number[]>;
  directions: number;
  pivot: { x: number; y: number; };
  data?: Record<string, unknown>;
  /** Whether the asset declared `outline: false`: the backend then needs an override of the lock for it (D-06, D-10). */
  outlineOff: boolean;
  /** The palette of the lock the asset was defined with. Reading its lists reads the whole palette. */
  palette: Palette;
  /** The paths of the style lock that every cell drawn so far read (LOCK-03), sorted: `palette.tokens.<name>`, `pixel.size`, `outline`, `light`, `facings`, or `palette.tokens` for the whole palette. */
  reads(): string[];
  /** Draws one cell of one direction into a new buffer of the cell's size: `frame` is the column of the strip (a still state or a frame of a clip when the asset has them). */
  renderCell(frame: number, direction: number): IndexedBuffer;
}
```

### `PixelAssetInput`

What `definePixelAsset` takes.

```ts
interface PixelAssetInput<L extends StyleSource> {
  /** The project's style lock: the JSON imported from `style.lock.json`. */
  lock: L;
  /** The asset's identifier; defaults to the sheet's name. */
  id?: string;
  /** A name for the exported sheet; defaults to the file name. */
  name?: string;
  /** The width of one cell in pixels, a whole number from 1. */
  width: number;
  /** The height of one cell in pixels, a whole number from 1. */
  height: number;
  /** How many frames across, a whole number from 1; default 1. Left out when the asset has `states` or `clips`: the strip is then made of them. */
  frames?: number;
  /** The playback speed recommended in frames per second; default 5. An asset with one clip that has its own `fps` takes the clip's. */
  fps?: number;
  /** Named animations over the frames, written to the atlas as `meta.animations`. */
  animations?: Record<string, number[]>;
  /** Still states, drawn one cell each, first in the strip: `{ closed: (ctx) => ..., open: (ctx) => ... }`. A transition clip joins two of them. The names are written to `meta.data.states` and each is a one-cell entry of `meta.animations`. */
  states?: Record<string, (context: PixelContext<Extract<keyof L["palette"]["tokens"], string>>) => void>;
  /** Clips, after the states in the strip, each drawn by `render` with `ctx.clip` saying which frame it is: loops, holds, whole-pixel offsets, events and transitions (see `PixelClipInput`). Written to `meta.animations` (a hold is a repeated index) and to `meta.data`, which then holds `clips`, `states` and `offsets`: an engine role's strict data has no field for the offsets, so `data.role` is left out of such an asset. */
  clips?: Record<string, PixelClipInput>;
  /** How many facings go down the sheet as rows (1, 4 or 8 have named directions); default 1. */
  directions?: number;
  /** `false` switches the outline pass off for this asset, which then draws its outline by hand (D-10). The lock allows it only through an override recorded in `style.lock.json` with a reason (D-06): `{ "target": "<asset id>", "field": "outline", "value": false, "reason": "..." }`. Without one the export of the sheet fails. */
  outline?: false;
  /** The anchor of every cell in whole pixels from its top left corner, usually where the object meets the ground. */
  pivot: { x: number; y: number; };
  /** Extra data for the game, written to the atlas as `meta.data`. */
  data?: Record<string, unknown>;
  /** Draws one cell. Left out only by an asset whose cells are all still states. */
  render?(context: PixelContext<Extract<keyof L["palette"]["tokens"], string>>): void;
}
```

### `PixelContext`

What `render` is given for one cell: the drawing calls, the buffer and palette they paint into, and where the cell is in the sheet.

```ts
interface PixelContext<T extends string = string> {
  /** The cell's buffer, `width` by `height`: index 0 is transparent. */
  buffer: IndexedBuffer;
  palette: Palette;
  /** The style lock's fields a drawing may read besides its tokens (`size`, `outline`, `light`, `facings`). */
  style: PixelStyle;
  width: number;
  height: number;
  /** The frame being drawn, from 0 to `frameCount - 1` (0 for a single image). In a clip it is the frame of the clip, and in a still state 0. */
  frame: number;
  frameCount: number;
  /** The frame as a fraction of the strip, `frame / frameCount`, from 0 up to but not including 1. In a clip it is the fraction of the clip. */
  t: number;
  /** The clip being drawn (`name`, `frame`, `frames` and `t`), or undefined for a still state and for an asset with no clips. */
  clip: PixelClipFrame | undefined;
  /** The still state being drawn, or undefined for a frame of a clip and for an asset with no states. */
  state: string | undefined;
  /** Draws the still state `name` into this cell: how the first and last frame of a transition are the stills it joins, pixel for pixel. */
  drawState(name: string): void;
  /** The direction (row) being drawn, from 0 to `directionCount - 1`: row 0 faces the camera and each next row turns clockwise on screen. */
  direction: number;
  directionCount: number;
  /** The name of the direction: `S` for one, `S W N E` for four, `S SW W NW N NE E SE` for eight, `D<index>` otherwise. */
  directionName: string;
  /** Runs the lock's outline pass on the cell (D-10, PX-06): the finishing pass, called last, once the parts are drawn. It reads `outline`, and for a selective outline the light and the ramps, so the sheet's read-set lists them. It draws nothing for `none`, and it is an Error for an asset that declared `outline: false`. */
  outline(): void;
  /** The tokens of a ramp of the lock, dark to light; an Error with the ramp names when there is none. Reads every ramp. */
  ramp(name: string): readonly T[];
  /** Shades the pixels of `region` that are not clear from their normal against the lock's light (D-11), with the steps of `ramp` (token names, dark to light, for example `ctx.ramp('amber')`). `light` defaults to the lock's. See `shadeByNormal`. */
  shade(region: ShadeRegion, normal: NormalAt, ramp: readonly T[], light?: LightSource | undefined): void;
  /** Paints `region` (a rectangle `{ x, y, w, h }` or a mask buffer) with `tokenA` and `tokenB` in an ordered pattern (D-13): `level` is a whole number from 0 (all `tokenA`) to 16 (all `tokenB`). The tokens must be neighbouring steps of one ramp of the lock, so the pattern is a soft step and not a jump. Reads every ramp. See `dither`. */
  dither(region: DitherRegion, tokenA: T, tokenB: T, level: number): void;
  /** The facing in radians, as `Frame3.facing` takes it: row 0 is π/2. */
  facing: number;
  /** A seeded random generator: the same seed gives the same numbers, so the same source draws the same pixels. */
  rng(seed: string | number): Rng;
  /** Sets one pixel to a token's color. */
  set(x: number, y: number, token: T): void;
  /** A horizontal run of `length` pixels from `(x, y)` to the right. */
  hLine(x: number, y: number, length: number, token: T): void;
  /** A vertical run of `length` pixels from `(x, y)` downward. */
  vLine(x: number, y: number, length: number, token: T): void;
  /** A filled rectangle of `w` by `h` pixels with its top left corner at `(x, y)`. */
  rect(x: number, y: number, w: number, h: number, token: T): void;
  /** The one-pixel outline of a rectangle of `w` by `h` pixels, inside the same box `rect` fills. */
  rectOutline(x: number, y: number, w: number, h: number, token: T): void;
  /** A straight line from `(x0, y0)` to `(x1, y1)`, both ends included (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number, token: T): void;
  /** The ellipse inscribed in the box `[x, x + w)` by `[y, y + h)`, by the integer midpoint method: its outline, or all of it when `fill` is true. A side of 1 is a line, 1 by 1 is one pixel. `w` and `h` are at most 8192. */
  ellipse(x: number, y: number, w: number, h: number, token: T, fill?: boolean | undefined): void;
  /** Recolors the region of pixels around `(x, y)` that share its index, 4-connected (up, down, left, right, never diagonal). It uses an explicit stack, so a large region cannot overflow the call stack, and gives the same result on every run. A seed outside the buffer, or one that already has the token's color, changes nothing. */
  floodFill(x: number, y: number, token: T): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` left to right; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorH(x?: number | undefined, y?: number | undefined, w?: number | undefined, h?: number | undefined): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` top to bottom; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorV(x?: number | undefined, y?: number | undefined, w?: number | undefined, h?: number | undefined): void;
  /** Copies `source` onto the buffer with its top left corner at `(x, y)`: index 0 (clear) is skipped, so what is under it stays; clipped at the edges. */
  stamp(source: IndexedBuffer, x: number, y: number): void;
  /** Fills closed outlines by scanline (D-09 path 3, packages/pixel/src/raster.ts): a pixel is filled if its centre is inside under `rule`, with no antialiasing, so a silhouette from a shape's points becomes clean pixels. `contours` are lists of `{ x, y }` points in buffer pixels, for example `shape.regions.map((region) => region.outer)`; with `nonzero` a hole is a contour of opposite winding. */
  fillContours(contours: readonly Contour[], rule: FillRule, token: T): void;
  /** Draws an ASCII matrix: one string per row, each character a pixel, `legend` mapping a character to a token. `.` is clear unless the legend gives it a token. Rows of different lengths, or a character the legend lacks, are an Error that names the row and the character; an empty matrix draws nothing. The top left of the matrix is at `(ox, oy)`, default `(0, 0)`. */
  drawMatrix(rows: readonly string[], legend: Readonly<Record<string, T>>, ox?: number | undefined, oy?: number | undefined): void;
}
```

### `PixelStyle`

The lock fields a drawing may read (D-38). Each is read through a getter that writes the field into the sheet's read-set, so
editing a field the sheet never read leaves its cache entry, its atlas and its manifest entry as they were.

```ts
interface PixelStyle {
  /** `pixel.size` of the lock: the character height preset, 16, 32 or 48. */
  size: number | undefined;
  /** `outline` of the lock: the mode and, for `single`, the token that colors it. */
  outline: { mode?: string | undefined; token?: string | undefined; } | undefined;
  /** `light` of the lock: a direction or a vector. */
  light: LightSource | undefined;
  /** `palette.ramps` of the lock: token names from dark to light, by ramp name. Reading it reads every ramp. */
  ramps: Record<string, readonly string[]>;
  /** `facings` of the lock: 4 or 8, undefined when the lock leaves it to the default. */
  facings: number | undefined;
}
```

### `StyleSource`

What a pixel asset may read of a style lock besides its tokens: the lock is the JSON itself, so every field here is optional.

```ts
interface StyleSource {
  palette: { tokens: Record<string, string>; } & { ramps?: Record<string, readonly string[]> | undefined; };
  pixel?: { size?: number | undefined; };
  outline?: { mode?: string | undefined; token?: string | undefined; };
  light?: LightSource;
  facings?: number;
}
```

### `TokenName`

The token names a lock has, as a union of string literals when the lock is a JSON import.

```ts
type TokenName<L extends PaletteSource> = keyof L["palette"]["tokens"] extends string ? string & keyof L["palette"]["tokens"] : never
```

### `Quadrant`

The four quarters of a tile.

```ts
type Quadrant = "ne" | "se" | "sw" | "nw"
```

### `QuadrantBuffers`

The twenty drawings of a blob set, each a square buffer of half the tile: one for each quarter in each look.

```ts
type QuadrantBuffers = { readonly ne: Readonly<Record<QuadrantState, IndexedBuffer>>; readonly se: Readonly<Record<QuadrantState, IndexedBuffer>>; readonly sw: Readonly<Record<QuadrantState, IndexedBuffer>>; readonly nw: Readonly<Record<QuadrantState, IndexedBuffer>>; }
```

### `QuadrantState`

The five looks of a quarter, by the two edge neighbours beside it (the horizontal one, west or east, and the vertical one, north or
south) and the corner neighbour between them:
- `inner`: both edge neighbours and the corner are set, the quarter is solid;
- `notch`: both edge neighbours are set and the corner is not, the quarter has the small bite of an inner corner;
- `edgeA`: only the horizontal neighbour is set, so the quarter's edge runs along its top or bottom (a horizontal divide);
- `edgeB`: only the vertical neighbour is set, so the quarter's edge runs along its left or right (a vertical divide);
- `outer`: neither edge neighbour is set, the quarter is the rounded outer corner.

```ts
type QuadrantState = "inner" | "edgeA" | "edgeB" | "outer" | "notch"
```

### `BlobTileSetInput`

A blob set: 4 quarters in 5 looks, or the north west quarter alone with `mirrorOk`.

```ts
interface BlobTileSetInput<L extends StyleSource> {
  template: "blob47";
  /** The twenty drawings, by quarter and look. With `mirrorOk: true` only `nw` is read. */
  quadrants: Readonly<Partial<Record<Quadrant, Readonly<Record<QuadrantState, TileDrawing<Extract<keyof L["palette"]["tokens"], string>>>>>>>;
  /** The art is symmetric: draw `nw` only, and the other quarters are its mirrors. Default false: all 20 are drawn. */
  mirrorOk?: boolean;
  /** The project's style lock. */
  lock: L;
  id?: string;
  name?: string;
  /** The side of a tile in pixels. A blob set needs an even side, so its four quarters meet at the middle. */
  size: number;
  /** What each character of an ASCII matrix is, as a token of the lock; needed when a drawing is a matrix. */
  legend?: Readonly<Record<string, Extract<keyof L["palette"]["tokens"], string>>>;
}
```

### `QuarterDrawings`

The five drawings of one quarter.

```ts
type QuarterDrawings<T extends string = string> = { readonly inner: TileDrawing<T>; readonly edgeA: TileDrawing<T>; readonly edgeB: TileDrawing<T>; readonly outer: TileDrawing<T>; readonly notch: TileDrawing<T>; }
```

### `TileContext`

What a drawing of a quarter or of a tile is given: the drawing calls, its buffer and the lock's ramps.

```ts
interface TileContext<T extends string = string> {
  buffer: IndexedBuffer;
  width: number;
  height: number;
  /** The tokens of a ramp of the lock, dark to light. */
  ramp(name: string): readonly T[];
  /** A dither inside this drawing (see `dither`): coordinates are the drawing's own, so a quarter at a multiple of 4 keeps the pattern. */
  dither(region: DitherRegion, tokenA: T, tokenB: T, level: number): void;
  /** Sets one pixel to a token's color. */
  set(x: number, y: number, token: T): void;
  /** A horizontal run of `length` pixels from `(x, y)` to the right. */
  hLine(x: number, y: number, length: number, token: T): void;
  /** A vertical run of `length` pixels from `(x, y)` downward. */
  vLine(x: number, y: number, length: number, token: T): void;
  /** A filled rectangle of `w` by `h` pixels with its top left corner at `(x, y)`. */
  rect(x: number, y: number, w: number, h: number, token: T): void;
  /** The one-pixel outline of a rectangle of `w` by `h` pixels, inside the same box `rect` fills. */
  rectOutline(x: number, y: number, w: number, h: number, token: T): void;
  /** A straight line from `(x0, y0)` to `(x1, y1)`, both ends included (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number, token: T): void;
  /** The ellipse inscribed in the box `[x, x + w)` by `[y, y + h)`, by the integer midpoint method: its outline, or all of it when `fill` is true. A side of 1 is a line, 1 by 1 is one pixel. `w` and `h` are at most 8192. */
  ellipse(x: number, y: number, w: number, h: number, token: T, fill?: boolean | undefined): void;
  /** Recolors the region of pixels around `(x, y)` that share its index, 4-connected (up, down, left, right, never diagonal). It uses an explicit stack, so a large region cannot overflow the call stack, and gives the same result on every run. A seed outside the buffer, or one that already has the token's color, changes nothing. */
  floodFill(x: number, y: number, token: T): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` left to right; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorH(x?: number | undefined, y?: number | undefined, w?: number | undefined, h?: number | undefined): void;
  /** Flips the box `[x, x + w)` by `[y, y + h)` top to bottom; with no box, the whole buffer. The box must lie inside the buffer. */
  mirrorV(x?: number | undefined, y?: number | undefined, w?: number | undefined, h?: number | undefined): void;
  /** Copies `source` onto the buffer with its top left corner at `(x, y)`: index 0 (clear) is skipped, so what is under it stays; clipped at the edges. */
  stamp(source: IndexedBuffer, x: number, y: number): void;
  /** Fills closed outlines by scanline (D-09 path 3, packages/pixel/src/raster.ts): a pixel is filled if its centre is inside under `rule`, with no antialiasing, so a silhouette from a shape's points becomes clean pixels. `contours` are lists of `{ x, y }` points in buffer pixels, for example `shape.regions.map((region) => region.outer)`; with `nonzero` a hole is a contour of opposite winding. */
  fillContours(contours: readonly Contour[], rule: FillRule, token: T): void;
  /** Draws an ASCII matrix: one string per row, each character a pixel, `legend` mapping a character to a token. `.` is clear unless the legend gives it a token. Rows of different lengths, or a character the legend lacks, are an Error that names the row and the character; an empty matrix draws nothing. The top left of the matrix is at `(ox, oy)`, default `(0, 0)`. */
  drawMatrix(rows: readonly string[], legend: Readonly<Record<string, T>>, ox?: number | undefined, oy?: number | undefined): void;
}
```

### `TileDrawing`

One drawing of a quarter or a tile: an ASCII matrix (one string per row, `legend` says what each character is) or a function that draws.

```ts
type TileDrawing<T extends string = string> = readonly string[] | ((context: TileContext<T>) => void)
```

### `TileSetInput`

```ts
type TileSetInput<L extends StyleSource> = BlobTileSetInput<L> | WangTileSetInput<L>
```

### `WangTileSetInput`

A Wang set of 16 tiles: one drawing for each combination of the four edges, keyed by its mask (north 1, east 2, south 4, west 8).

```ts
interface WangTileSetInput<L extends StyleSource> {
  template: "wang16";
  /** The sixteen tiles, keyed by edge mask 0 to 15. Each drawing is given the whole tile. */
  tiles: Readonly<Record<number, TileDrawing<Extract<keyof L["palette"]["tokens"], string>>>>;
  /** The project's style lock. */
  lock: L;
  id?: string;
  name?: string;
  /** The side of a tile in pixels. A blob set needs an even side, so its four quarters meet at the middle. */
  size: number;
  /** What each character of an ASCII matrix is, as a token of the lock; needed when a drawing is a matrix. */
  legend?: Readonly<Record<string, Extract<keyof L["palette"]["tokens"], string>>>;
}
```

### `DitherRegion`

Where a dither paints: a rectangle `[x, x + w)` by `[y, y + h)` of the buffer, or a mask buffer of the same size whose pixels that are not clear are in the region.

```ts
type DitherRegion = IndexedBuffer | { readonly x: number; readonly y: number; readonly w: number; readonly h: number; }
```

### `CellGrid`

A cell in art pixels: `key` is `CLEAR` for a pixel with alpha 0, otherwise its color as `(r << 16) | (g << 8) | b`.

```ts
interface CellGrid {
  width: number;
  height: number;
  key: Int32Array<ArrayBufferLike>;
}
```

### `ClipView`

A clip of a sheet, as the atlas states it.

```ts
interface ClipView {
  name: string;
  /** The columns of the strip it plays, in order, with the cells a hold repeats counted once: one entry for each frame of the clip. */
  columns: number[];
  loop: boolean;
  /** A transition: the states it joins. */
  from?: string;
  to?: string;
  /** The declared shift of each frame, when the clip declares them for all of its frames. */
  offsets?: { x: number; y: number; }[];
}
```

### `EdgeMismatch`

A join between two tiles that disagree: the tile before (left or above), the tile after, the edge of the first, and the first pixel of that edge that differs.

```ts
interface EdgeMismatch {
  first: number;
  second: number;
  firstMask: number;
  secondMask: number;
  edge: "east" | "south";
  /** The position along the facing edge, in art pixels (a row for the east edge, a column for the south edge). */
  at: number;
}
```

### `NearPair`

A pair of tokens closer than the threshold.

```ts
interface NearPair {
  a: { token: string; hex: string; };
  b: { token: string; hex: string; };
  distance: number;
}
```

### `RampStep`

A pair of consecutive steps of a ramp that does not get lighter, as the check found it.

```ts
interface RampStep {
  ramp: string;
  from: { token: string; hex: string; };
  to: { token: string; hex: string; };
  /** The OKLab lightness gained from `from` to `to`; at or below the threshold it is a finding. */
  gain: number;
}
```

### `Picture`

An indexed picture: `buffer` holds indices, 0 is clear and `colors[i - 1]` is the color of index `i`.

```ts
interface Picture {
  buffer: IndexedBuffer;
  colors: readonly Rgb[];
}
```

### `ReviewKind`

One review image.

```ts
type ReviewKind = "gray" | "silhouette" | "flipped" | "one-to-one" | "side-by-side" | "filmstrip" | "onion-skin"
```

### `Rgb`

Red, green and blue, whole numbers from 0 to 255.

```ts
type Rgb = readonly [number, number, number]
```

