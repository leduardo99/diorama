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
  - [`definePixelAsset`](#definepixelasset)
  - [`isPixelAsset`](#ispixelasset)
  - [`pixelDirection`](#pixeldirection)
- [Types & Interfaces](#types--interfaces)
  - [`Palette`](#palette)
  - [`PaletteSource`](#palettesource)
  - [`ReadRecorder`](#readrecorder)
  - [`Drawing`](#drawing)
  - [`PixelAsset`](#pixelasset)
  - [`PixelAssetInput`](#pixelassetinput)
  - [`PixelContext`](#pixelcontext)
  - [`PixelStyle`](#pixelstyle)
  - [`StyleSource`](#stylesource)
  - [`TokenName`](#tokenname)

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

### `pixelDirection`

The pixel art direction.

```ts
const pixelDirection: ArtDirection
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
  /** Draws an ASCII matrix: one string per row, each character a pixel, `legend` mapping a character to a token. `.` is clear unless the legend gives it a token. Rows of different lengths, or a character the legend lacks, are an Error that names the row and the character; an empty matrix draws nothing. The top left of the matrix is at `(ox, oy)`, default `(0, 0)`. */
  drawMatrix(rows: readonly string[], legend: Readonly<Record<string, T>>, ox?: number | undefined, oy?: number | undefined): void;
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
  /** The palette of the lock the asset was defined with. Reading its lists reads the whole palette. */
  palette: Palette;
  /** The paths of the style lock that every cell drawn so far read (LOCK-03), sorted: `palette.tokens.<name>`, `pixel.size`, `outline`, `light`, `facings`, or `palette.tokens` for the whole palette. */
  reads(): string[];
  /** Draws one frame of one direction into a new buffer of the cell's size. */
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
  /** How many frames across, a whole number from 1; default 1. */
  frames?: number;
  /** The playback speed recommended in frames per second; default 5. */
  fps?: number;
  /** Named animations over the frames, written to the atlas as `meta.animations`. */
  animations?: Record<string, number[]>;
  /** How many facings go down the sheet as rows (1, 4 or 8 have named directions); default 1. */
  directions?: number;
  /** The anchor of every cell in whole pixels from its top left corner, usually where the object meets the ground. */
  pivot: { x: number; y: number; };
  /** Extra data for the game, written to the atlas as `meta.data`. */
  data?: Record<string, unknown>;
  /** Draws one cell. */
  render(context: PixelContext<Extract<keyof L["palette"]["tokens"], string>>): void;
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
  /** The frame being drawn, from 0 to `frameCount - 1` (0 for a single image). */
  frame: number;
  frameCount: number;
  /** The frame as a fraction of the strip, `frame / frameCount`, from 0 up to but not including 1. */
  t: number;
  /** The direction (row) being drawn, from 0 to `directionCount - 1`: row 0 faces the camera and each next row turns clockwise on screen. */
  direction: number;
  directionCount: number;
  /** The name of the direction: `S` for one, `S W N E` for four, `S SW W NW N NE E SE` for eight, `D<index>` otherwise. */
  directionName: string;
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
  light: { direction?: string | undefined; vector?: readonly number[] | undefined; } | undefined;
  /** `facings` of the lock: 4 or 8, undefined when the lock leaves it to the default. */
  facings: number | undefined;
}
```

### `StyleSource`

What a pixel asset may read of a style lock besides its tokens: the lock is the JSON itself, so every field here is optional.

```ts
interface StyleSource {
  pixel?: { size?: number | undefined; };
  outline?: { mode?: string | undefined; token?: string | undefined; };
  light?: { direction?: string | undefined; vector?: readonly number[] | undefined; };
  facings?: number;
  palette: { tokens: Record<string, string>; };
}
```

### `TokenName`

The token names a lock has, as a union of string literals when the lock is a JSON import.

```ts
type TokenName<L extends PaletteSource> = keyof L["palette"]["tokens"] extends string ? string & keyof L["palette"]["tokens"] : never
```

