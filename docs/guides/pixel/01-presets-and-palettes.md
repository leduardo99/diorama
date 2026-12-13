# Presets and Palettes (pixel projects)

**Purpose.** Start a pixel project from a size preset or from a palette of your own, and know what its style lock holds. Every color of the project is a token of `style.lock.json`; nothing else writes one.

**Reference.** The lock's schema is `styleLockSchema` in `packages/schema/src/style-lock.ts`; `tokensOf`, `rampOf` and the color helpers are in [`docs/api/core.md`](../../api/core.md). The layout rules of a project are in [ARCHITECTURE.md](../../ARCHITECTURE.md).

---

## 1. What the lock holds for a pixel project

`style.lock.json` sits at the project's root. A pixel project's lock sets `direction` to `pixel` and fills the `pixel` block; the fields that matter most:

| Field | What it says |
| :--- | :--- |
| `pixel.size` | The height of a standing character in pixels: 16, 32 or 48. Everything is drawn to this measure. |
| `pixel.colors` | How many colors the palette keeps (2 to 255). It follows the palette when you import one. |
| `pixel.cellColors` | Optional. The most colors one cell of a sheet may use (2 to 255), checked by rule PX-02. Without it a cell may use as many as the palette keeps (`pixel.colors`). Set it lower to hold every image to a few colors out of a wider palette; the presets leave it out. |
| `pixel.exportScale`, `pixel.displayScale` | The whole-number scale the sheet is written at, and the scale a game or the viewer shows it at. |
| `palette.tokens` | Every color of the project by name, each `#rrggbb` in lowercase. |
| `palette.ramps` | Token names from dark to light, in the order written. A token may be in several ramps. |
| `palette.highlights` | The tokens one isolated pixel may use, such as a glint. |
| `outline` | `none`, `single` (with the `token` of its color) or `selective`. |
| `light` | The key light as one of eight directions (`n` to `nw`) or a vector. One light for the whole project. |
| `facings` | 4 (the default) or 8. |
| `scale.character` | The character's height, which is `pixel.size` in a preset. |
| `palette.source` | Where a public palette came from: name, author, url, licence and the day it was read. |

Token names are `<ramp>.<step>`, steps counted from 0 for the darkest: `skin.0`, `skin.1`, `skin.2`. A color is always a token name in code, never a literal.

## 2. Start from a size preset

A preset is a complete lock named by its measure and by nothing else. Diorama has no look of its own: the palettes below are a starting point to replace.

| Preset | Character height | Colors | Shown at |
| :--- | :--- | :--- | :--- |
| `pixel-16` | 16 px | 16 | 4x |
| `pixel-32` | 32 px | 32 | 3x |
| `pixel-48` | 48 px | 32 | 2x |

Each palette has a neutral ramp from near-black to near-white and ramps for skin, warm, cool and green colors, three to seven steps each, authored for Diorama. Every ramp gets lighter at each step in OKLab lightness, and no two colors sit closer than a viewer can tell apart. The outline is the darkest token, the light comes from the upper left, and `facings` is 4.

```bash
npm run new-project -- my-game --direction pixel --preset pixel-32
```

`--preset` needs `--direction pixel`, and `--direction pixel` alone starts from `pixel-32`. The project gets `style.lock.json` and an empty `sheets/`, and no `src/theme.ts`: its assets read tokens from the lock. `--direction painted` and `--direction volume` keep the usual template and only set the lock's `direction`. `--genre` needs a theme, so a pixel project does not take it. The viewer's New project tab does the same: pick Pixel art, a size, and optionally a palette file, whose proposed ramps and notes (section 3) it shows before it creates anything.

Then look at what you have:

```bash
npm run style-lock -- show my-game
npm run check -- my-game
```

## 3. Bring your own palette

A palette comes from a file: `.hex` (one `rrggbb` per line), `.gpl` (a GIMP palette) or a PNG of swatches, whose distinct opaque colors are read in raster order. A PNG with more than 256 of them is a picture, not a palette, and is refused.

```bash
npm run palette -- import colors.hex
```

The command prints a proposal and writes nothing. It groups the colors without adding, dropping or changing one:

- Grays (OKLab chroma under 0.02) form the `neutral` ramp.
- The other colors are grouped by hue, going around the wheel from just after its widest gap, and a ramp keeps growing while the next hue is within 25 degrees. A ramp is named `hue` and its mean hue in degrees: `hue029`.
- Each ramp is ordered dark to light by OKLab lightness, the hex string breaking a tie.

The thresholds (0.02, 25 degrees) are starting points. Read the proposal as one, not as a verdict. What it flags:

| Note | It means | What to do |
| :--- | :--- | :--- |
| `equal-lightness` | Two colors of one ramp have the same lightness, so the ramp does not get lighter at that step (CL-02). | Change one of them, or keep both and know the step is flat. |
| `near-duplicate` | Two colors are closer than 0.02 in OKLab, or one is listed twice (CL-04). | Drop one from the file. |
| `ramp-length` | A ramp has fewer than 2 colors or more than 9. | A lone color has nothing to shade with; a ramp of ten is probably two. |

`--json` prints the same proposal as data (`paletteImportSchema` in the schema package). To make it the project's palette:

```bash
npm run palette -- import colors.hex --project my-game --write
```

This replaces the lock's tokens, ramps and highlights, sets `pixel.colors`, keeps the outline's token if the new palette has it and otherwise takes the darkest color, and records `palette.source` with the file's name and `licence: "user-supplied"`. It stops, naming the token and the files, when code of the project still reads a token the new palette would remove. A new project can start with the palette: `npm run new-project -- my-game --direction pixel --palette colors.hex`.

## 4. Public palettes and their licences

A public palette is stored in Diorama only when its author's own page grants a licence that allows it; the licence is recorded in the palette's `source`. The PICO-8 palette is stored (its author publishes it under CC0): `--palette pico-8` starts a project from it. A palette whose author states no licence is not stored. Download its `.hex` or `.gpl` file and import it as above: the lock records it as `user-supplied`, and it stays yours to credit as its author asks.

```bash
npm run new-project -- my-game --direction pixel --preset pixel-16 --palette pico-8
```

## Checklist

- The project starts with `--direction pixel` and a preset, or with an imported palette.
- Every color is a token of `style.lock.json`, named `<ramp>.<step>`.
- Each ramp gets lighter at every step, and the notes of the import are read, not skipped.
- A palette from outside records its `source`.
