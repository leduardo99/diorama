/**
 * Diorama Pixel
 *
 * Pixel-art assets with no browser: an indexed buffer (index 0 is transparent), the palette of the project's style lock, and
 * drawing calls that take token names and whole numbers (and ASCII matrices with a legend of tokens). A color, a fraction, an angle or an alpha cannot be expressed, so a
 * pixel sheet has no antialiased, semi-transparent or off-palette pixel. It imports `@diorama/core` and nothing else; the pixel
 * backend (apps/cli/render/backends/pixel.ts) lays the cells out and writes the indexed PNG. Drawing also has the outline pass, shading from the light and integer transforms.
 */

export { IndexedBuffer, MAX_BUFFER_SIDE } from './buffer.js';
export { MAX_PALETTE_COLORS, WHOLE_PALETTE, paletteOf, snapToPalette, tokenPath, type Palette, type PaletteSource, type ReadRecorder } from './palette.js';
export { MAX_COORDINATE, createDrawing, type Drawing } from './primitives.js';
export { fillContours, MAX_CONTOUR_POINTS, type Contour, type ContourPoint, type FillRule } from './raster.js';
export { CORNER_ARM, isDoublePixel, outline, type OutlineRule } from './outline.js';
export { DIRECTIONS_8, lightStep, type Direction8, type LightSource } from './light.js';
export { shadeByNormal, type Normal, type NormalAt, type ShadeRegion } from './shade.js';
export { crop, flipH, flipV, pad, rotate90, scaleInt, translate } from './transform.js';
export { clipData, layoutClips, type PixelCellPlan, type PixelClipEvent, type PixelClipFrame, type PixelClipInput, type PixelClipLayout, type PixelOffset } from './clips.js';
export { definePixelAsset, isPixelAsset, type PixelAsset, type PixelAssetInput, type PixelContext, type PixelStyle, type StyleSource, type TokenName } from './asset.js';
export { BLOB_BITS, BLOB_MASKS, EDGE_BITS, QUADRANTS, QUADRANT_STATES, composeBlob, quadrantState, reduceBlob, wangMasks, type Quadrant, type QuadrantBuffers, type QuadrantState } from './autotile.js';
export { definePixelTileSet, type BlobTileSetInput, type QuarterDrawings, type TileContext, type TileDrawing, type TileSetInput, type WangTileSetInput } from './tileset.js';
export { DITHER_LEVELS, dither, type DitherRegion } from './dither.js';
export * from './review/index.js';
export { pixelDirection } from './direction.js';
export { binaryAlpha, colorBudget, doubles, integerGrid, jitter, loopClosure, transitionEnds, clipsOf, stillOf, badRampSteps, nearDuplicateFindings, nearDuplicates, nearPairs, orphans, outlineLight, outlineThickness, paletteClosure, pixelChecks, protrusions, rampOrder, rampOrderFindings, THRESHOLDS, coverageOf, mismatchesOf, sameMaterial, seamsOf, CLEAR, tokensOfLock, tileCoverage, tileEdges, tileWrap, type CellGrid, type ClipView, type EdgeMismatch, type NearPair, type RampStep } from './checks/index.js';
