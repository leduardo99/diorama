/**
 * `@diorama/core/measure`: what every heuristic check measures with (CHK-03, D-34). The alpha mask of an RGBA image, the distance of its
 * pixels to the edge, its connected regions, OKLab lightness, the plane and radial fits of a lightness field, and the validity of a normal map and the texture memory of a sheet (VOL-02). Typed arrays in, numbers
 * out, no pixel cell grid, no clock and no random: the same picture gives the same numbers.
 */

export * from './mask.js';
export * from './fit.js';
export * from './normal-map.js';
export * from './emissive.js';
