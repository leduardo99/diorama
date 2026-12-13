# Guides

How to use each module of the engine, and when. A guide explains the choices the engine cannot make for you; the exact signatures are in the generated [API reference](../api/), and the layout of a project is in [ARCHITECTURE.md](../ARCHITECTURE.md). The skills in `.agents/skills/` read these guides for you: start from [`diorama`](../../.agents/skills/diorama/SKILL.md).

## `@diorama/draw`: the drawing layer

[`packages/draw/README.md`](../../packages/draw/README.md) stays with its module. Geometry, paths, styles and procedural textures; volumes, effects and the HUD draw with them. Reference: [geometry](../api/draw-geometry.md), [paths](../api/draw-paths.md), [styles](../api/draw-styles.md), [textures](../api/draw-textures.md).

## `@diorama/volume`: props, scenery, effects, items and the HUD

| Guide | Read it to |
| :--- | :--- |
| [01 Space, camera and facings](volume/01-space-camera-and-facings.md) | place volumes in the shared camera and light, choose the number of facings, set the pivot and read the sheet layout |
| [02 Volumes and the stage](volume/02-volumes-and-stage.md) | choose between solids, round volumes, tubes and decals, and know how the stage sorts them |
| [03 Props, scenery and equipment](volume/03-props-scenery-and-equipment.md) | plan a prop, a scenery piece or an equipment piece against the project's world scale |
| [04 Scenery kits](volume/04-scenery-kits.md) | declare the game's space profile and build floors, walls and fences that connect, scenes as data and tile sets |
| [05 Living scenery](volume/05-living-scenery.md) | give pieces states and clips (doors, chests, levers, breakables, flames) and export the navigation |
| [06 Effects, items and the HUD](volume/06-effects-items-and-hud.md) | write effects cued on character events, items and inventory icons, and the HUD (nine-slice panels, bars, bitmap fonts, cursors) |

Reference: [volume](../api/volume.md), and [core](../api/core.md) for the HUD helpers.

## `@diorama/rig`: characters and creatures

| Guide | Read it to |
| :--- | :--- |
| [01 Skeletons and creatures](rig/01-skeletons-and-creatures.md) | choose or write a skeleton: humanoid, quadruped, spider, bird, serpent or your own |
| [02 Gaits and clips](rig/02-gaits-and-clips.md) | make a skeleton move: locomotion, idles, attacks, events and the motion check |
| [03 Skins and character assets](rig/03-skins-and-character-assets.md) | declare a character with `defineCharacter`, draw its skin, sockets, cells and pivot |
| [04 The atlas contract](rig/04-atlas-contract.md) | what a game or the viewer's Playground can rely on in the exported files, and the playing rules |
| [05 Gear and outfits](rig/05-gear-and-outfits.md) | build equipment (wearables, carried and held items, effects) as reusable parts and dress characters with them |
| [06 Holding items](rig/06-holding-items.md) | make hands hold what a character holds: the item in the palm, a fist that closes on it, two-handed items, the wrist's limits and the grip checks |

Reference: [rig](../api/rig.md).

## Pixel art: styles locked to a palette

| Guide | Read it to |
| :--- | :--- |
| [01 Presets and palettes](pixel/01-presets-and-palettes.md) | start a pixel project from a size preset or your own palette, and read what its style lock holds |
| [02 Drawing](pixel/02-drawing.md) | draw a pixel asset from tokens: primitives, ASCII matrices, vector silhouettes, the outline pass, shading from the light, integer transforms and a repeating tile |
| [03 Tiles](pixel/03-tiles.md) | make a tile set a game places by neighbours: a blob set from 20 quarters, a Wang set from edges, the table in the atlas, the dither and the checks that hold a set together |
| [04 Animation](pixel/04-animation-and-review.md) | animate a prop or an effect frame by frame: clips with holds, offsets and events, still states and transitions, and the checks for loops, transitions and jitter |

Reference: [core](../api/core.md) for `tokensOf` and the color helpers, [pixel](../api/pixel.md) for the drawing calls.

## `@diorama/runtime`: playing the exports

[`packages/runtime/README.md`](../../packages/runtime/README.md) stays with its package. It reads exported sheets and plays them in a game, as rig guide 04 says: characters, the effects they cue, movement on a scene's navigation, the depth order and the geometry of interface pieces. Reference: [runtime](../api/runtime.md).

## Where a guide ends

The quality bar, the readability checks and the motion rules every style must clear are not guides: they are references of the [`diorama-review` skill](../../.agents/skills/diorama-review/SKILL.md) (`references/quality-bar.md`, `references/readability.md`, `references/motion.md`), because they are checked on every asset.
