# Materials and the painterly finish (`@diorama/volume`)

**Purpose.** Make a wall read as cut stone, a floor as cobbles and a roof as overlapping tiles, without drawing a stone by hand. A material is declared once in the style lock; every solid painted with it gets the same colors, the same line and stones of the same size.

**API reference:** [`docs/api/volume.md`](../../api/volume.md) (`materialStyle`, `outlineOf`, `SurfaceFinish`, `defineSurfacePattern`). Signatures are not repeated here.

---

## 1. Declare the material in the lock

```json
"palette": {
  "ramps": { "masonry": ["masonryDeep", "masonryDark", "masonry", "masonryLit", "masonryBright"] }
},
"outline": { "mode": "single", "token": "ink", "weight": 1.25 },
"materials": {
  "wall": { "ramp": "masonry", "pattern": "blocks", "brush": "clean" },
  "slabs": { "ramp": "masonry", "pattern": "blocks", "brush": "clean", "scale": 1.6 }
}
```

- **`ramp`** names a ramp of the palette. Give it **five** tones. The faces keep to the inner three, so a face in shadow still has a darker tone for its joints and a lit face a lighter one for its lips. With three tones the darkest faces show no joints. Keep neighbouring tones close: the steps between stones are the steps of the ramp, and wide ones turn a wall into a patchwork.
- **`pattern`** is one of the six below, or one the project defines (§4).
- **`brush`** draws the lips and the cracks: `clean` or `ribbon` for a crisp edge, `chalk` or `bristle` for a dry one. Bodies are always flat.
- **`scale`** makes the stones or boards larger (default 1). Patterns are drawn in metres, and the lock's `scale.character` says how large a metre is, so a block is the same size against the character in every project.
- **`outline.weight`** is one number for the set: the contour of every object and the line round every part. Lines inside a surface take half of it.

A material with a ramp the palette does not have is refused by `check`. An unknown pattern or brush is refused, by name, when the material is used.

## 2. Use it

```ts
import { materialStyle, outlineOf, type MaterialLock } from '@diorama/volume';
const gateWall = (lock: MaterialLock) => materialStyle(lock, 'wall', { seed: 'gate:wall' });
const contour = (lock: MaterialLock) => outlineOf(lock).contour;
```

The first is the style of a part (`stage.object().add(wall, style)`), the second goes to the project's `Camera` (`contour`).

Call `materialStyle` and `outlineOf` in the theme and let assets name materials. `seed` says which stones: name the asset and the part, so two walls do not show the same ones.

The finish does the rest:

- **It is fixed to the object.** The marks are laid on the face, not on the screen, so they do not slide when the object turns or moves.
- **It lies the right way.** Rows are level on a wall and run across the slope of a roof, whichever way the solid was extruded; on a level face they follow the longer side. `turn: 1` stands the boards up. A part that tumbles needs `turn: 'chart'`, which holds the pattern to the part when "down" changes.
- **It fits.** A whole number of stones fills a face, the courses of a solid meet at its corners, and a round tower built from many facets is one surface.
- **It follows the light.** The lip of a stone that faces the light is one step lighter, the one across from it one step darker.

It paints the faces of solids (`Solid.box`, `Solid.extrude`). Round volumes take the material's ramp and outline and no pattern.

## 3. The patterns

| Pattern | Reads as | Default cell (metres) |
| :--- | :--- | :--- |
| `blocks` | cut stone in uneven courses, with chipped corners, small stones and a crack now and then | 0.5 x 0.25 |
| `cobble` | cobbles or flagstones that fit each other | 0.25 |
| `shingle` | overlapping roof tiles, with the shadow each row casts on the next | 0.3 x 0.2 |
| `planks` | boards with butt joints, a stroke of grain and a few knots | 1 x 0.25 |
| `weave` | a coarse weave: matting, a basket, a heavy rug | 0.24 |
| `grain` | the lines of wood or brushed metal on one piece | 0.5 x 0.1 |

## 4. A pattern of your own

A pattern returns marks and draws nothing. Each mark has points in the plane of the face (`u` along it, `v` down), a `role` (`body`, `joint` or `bevel`) and a `shade`: -1, 0 or 1 step from the tone of the face. What the bodies leave bare is painted as the joint.

```ts
import { cellHash, defineSurfacePattern, type Mark } from '@diorama/volume';
const slat = (j: number, wear: number, u0: number, u1: number): Mark => ({ shape: 'poly', role: 'body', shade: 0, cell: [0, j], points: [[u0, j * 0.2 + 0.02], [u1, j * 0.2 + 0.02], [u1, j * 0.2 + 0.18 - wear], [u0, j * 0.2 + 0.18 - wear]] });
defineSurfacePattern('slats', (seed, _options, { u0, v0, u1, v1 }) => Array.from({ length: Math.ceil((v1 - v0) / 0.2) + 1 }, (_, k) => k + Math.floor(v0 / 0.2)).map(j => slat(j, (cellHash(seed, 0, j) / 2 ** 32) * 0.04, u0, u1)));
```

- Take every random number from `cellHash(seed, i, j)` of the cell, never from one stream over the region.
- Vary the sizes and leave some bodies without detail. Equal cells with equal highlights read as wallpaper.
- Do not give a body the shade -1: that is the tone of the joints, and it reads as a hole.

## 5. What it never does

- **Steps, not gradients.** Every mark is an opaque color of the material's ramp, at most one step from the tone the light picked for the face. No alpha, no blend.
- **No speckle.** A mark under a pixel is left out. A face paints at most one mark for every 48 px of its area: details go first, and a face too small for its stones, such as the edge of a thin slab, stays plain. If a wall stays plain, its stones are too small for the sprite: raise `scale`.
- **No change of silhouette.** The alpha of the sheet is the same with and without the finish, and the normal and id maps do not know it.

## 6. Quick decision table

| Situation | Recommended | Avoid | Reason |
| :--- | :--- | :--- | :--- |
| A wall, floor, roof or deck | A lock material with a pattern | A texture (`Stipple`, `Grit`) on the face | A texture is laid on the screen and slides when the object turns. |
| A single beam, a tool handle | `grain`, or a plain ramp | `planks` | One piece of wood has no joints. |
| A small prop (a box on a shelf) | A plain ramp, or a larger `scale` | A pattern of 3 px stones | Detail under the size a sprite can show is noise. |
| Two kinds of stone side by side | Two materials with ramps of their own | One material with another `seed` | The seed changes the stones, not the material. |
| A special stone (a keystone, a carved lintel) | A solid or a decal of its own | A change to the pattern | The pattern is the background it stands on. |
