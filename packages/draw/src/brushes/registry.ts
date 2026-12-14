/**
 * @diorama/draw - the brush registry the stroke style draws through, and the types of a brush.
 *
 * Projects import `defineBrush`, `listBrushes` and `describeBrush` from `@diorama/draw`.
 */

export { brushRegistry, type BrushRegistry } from '../internal/brush-registry.js';
export type {
  BrushLine,
  BrushParams,
  BrushBase,
  BrushDraw,
  BrushGeometry,
  BrushSegment,
  BrushDefinition,
  BrushDescription,
} from './define.js';
