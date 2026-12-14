# `@diorama/draw`

The drawing layer of Diorama. `@diorama/volume` projects every solid, round volume, tube and decal into these shapes, so a project's ramps, strokes, textures and `inside` callbacks style them; effects and the HUD (`packages/core/src/ui.ts`) draw with them directly.

- **Geometry:** `Polygon`, `Path` and `Shape` (booleans, offsets, rounded corners, deformations, anchors), plus `scatterAlong` and `attach` for placement.
- **Styles:** `ShapeStyle` (fill, cel shading, shadow, textures, `inside`, stroke) and `StrokeStyle`, which draws with the brush named in `renderer`.
- **Brushes:** a registry of named line renderers. The built-in ones are `'ribbon'` (calligraphic, the default), `'clean'` (uniform, used for volume edges and outlines), `'chalk'` and `'bristle'` (dry media, for accents and bevels). `defineBrush` adds one, `listBrushes` and `describeBrush` list and describe them. Every brush draws from a seed, so the same stroke makes the same pixels.
- **Textures and color:** `Stipple`, `Hatch`, `Grit`; `alpha`, `lerpColor`, `parseColor`.

Import only from `@diorama/draw`; files under `internal/` are private. Signatures are in the generated reference, [`docs/api/`](../../docs/api/) (`draw-*.md`); run `npm run docs:api` after changing exported symbols.

## Brushes

A stroke names its brush in `renderer` and the registry draws it. A built-in brush's factory returns a `StrokeStyle`; give it a seed so the grain is the same on every export:

```ts
import { brushes } from '@diorama/draw';
const accent = brushes.chalk({ width: 4, color: '#6b4f3a', seed: 7 });
```

A brush of your own gets typed parameters with defaults, can extend another brush and can reshape the line first (`path`):

```ts
import { defineBrush } from '@diorama/draw';
const split = defineBrush({ name: 'split', extends: 'clean', path: ({ points }) => [points.slice(0, 2), points.slice(1)] });
```

`listBrushes()` names every registered brush and `describeBrush(name)` its parameters. Registering a name twice with another definition throws; pass `override: true` to replace one on purpose. A name that is not registered throws and lists the ones that are.
