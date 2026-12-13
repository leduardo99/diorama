# Pixel art guides

How to make pixel-art assets with Diorama. A pixel project is locked to one style: its colors, its size, its outline and its light are written once in `style.lock.json`, and every asset reads them.

| Guide | Read it to |
| :--- | :--- |
| [01 Presets and palettes](01-presets-and-palettes.md) | start a pixel project from a size preset or your own palette, and read what its style lock holds |
| [02 Drawing](02-drawing.md) | draw a pixel asset from tokens: the three ways to put pixels in a cell, the outline pass, shading from the light, integer transforms and a tile that repeats |
| [03 Tiles](03-tiles.md) | make a tile set a game places by neighbours: a blob set from 20 quarters, a Wang set from edges, the table in the atlas, the dither and the checks that hold a set together |
| [04 Animation](04-animation-and-review.md) | animate a prop or an effect frame by frame: clips with holds, offsets and events, still states and transitions, and the checks for loops, transitions and jitter |

The layout of a project is in [ARCHITECTURE.md](../../ARCHITECTURE.md), and the other guides are listed in the [guides index](../README.md).
