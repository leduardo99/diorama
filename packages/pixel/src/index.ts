/**
 * Diorama Pixel
 *
 * Pixel-art assets with no browser: an indexed buffer (index 0 is transparent), the palette of the project's style lock, and
 * drawing calls that take token names and whole numbers. A color, a fraction, an angle or an alpha cannot be expressed, so a
 * pixel sheet has no antialiased, semi-transparent or off-palette pixel. It imports `@diorama/core` and nothing else; the pixel
 * backend (apps/cli/render/backends/pixel.ts) lays the cells out and writes the indexed PNG.
 */

export { IndexedBuffer, MAX_BUFFER_SIDE } from './buffer.js';
export { MAX_PALETTE_COLORS, paletteOf, snapToPalette, type Palette, type PaletteSource } from './palette.js';
export { MAX_COORDINATE, createDrawing, type Drawing } from './primitives.js';
export { definePixelAsset, isPixelAsset, type PixelAsset, type PixelAssetInput, type PixelContext, type TokenName } from './asset.js';
export { pixelDirection } from './direction.js';
