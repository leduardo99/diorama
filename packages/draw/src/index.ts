/**
 * @diorama/draw - the drawing layer of Diorama.
 *
 * Shapes, paths, booleans, deformations, fill and stroke styles, procedural textures and color helpers.
 * `@diorama/volume` projects every part into these shapes; effects and the HUD draw with them directly.
 */

// Side-effect registration: the boolean engine behind union/subtract/intersect, and the built-in brushes.
import './internal/boolean.js';
import './brushes/builtin.js';

// Geometry
export { Shape, CompoundShape, type PolygonRegion } from './shapes/shape.js';
export { Polygon } from './shapes/polygon.js';
export { Path, PathBuilder } from './shapes/path.js';
export { Group, type GroupItem, type GroupEntry, type ItemStyle } from './shapes/group.js';

// Brushes: the registry a stroke resolves its `renderer` in, and the built-in brushes
export {
  defineBrush,
  listBrushes,
  describeBrush,
  type BrushFactory,
  type BrushDefinition,
  type BrushDescription,
  type BrushLine,
  type BrushSegment,
  type BrushParams,
  type BrushBase,
  type BrushDraw,
  type BrushGeometry,
  type ParamSpec,
  type ParamSpecs,
  type ParamDescription,
} from './brushes/define.js';
export { brushes } from './brushes/builtin.js';

// Styles
export { StrokeStyle } from './styles/stroke-style.js';
export { ShapeStyle } from './styles/shape-style.js';

// Symmetry
export { mirror, revolve, type MirrorOptions, type RevolveOptions } from './ops/symmetry.js';

// Lit surfaces: which step of a ramp a normal under a light takes
export { rampStepFor, stepOfAmount, AMBIENT_REF, MAX_STEPS, MIN_STEPS, type Direction3, type StepLight } from './shapes/lit.js';

// Placement
export {
  attach,
  scatterAlong,
  type AttachOptions,
  type Scatterable,
  type ScatterAlongOptions,
} from './ops/place.js';

// Procedural textures
export { Hatch } from './textures/hatch.js';
export { Stipple } from './textures/stipple.js';
export { Grit } from './textures/grit.js';

// Color utilities
export { alpha, lerpColor, parseColor, type RGBA } from '@diorama/core/color';

// Core types & options interfaces
export type {
  Point,
  Paint,
  Bounds,
  InsideCallback,
  ShapeLike,
  Placeable,
  PolygonOptions,
  RectOptions,
  CircleOptions,
  EllipseOptions,
  LineOptions,
  LineShapeOptions,
  ArcOptions,
  CurveOptions,
  SplineOptions,
  BezierOptions,
  WaveOptions,
  WaveShapeOptions,
  WobbleOptions,
  StrokeOptions,
  StrokeInput,
  ShadowOptions,
  ShapeStyleOptions,
  CelShadeOptions,
  StarOptions,
  CrescentOptions,
  LobeDefinition,
  LobesOptions,
  RibbonWidth,
  StemOptions,
  BuiltinBrushName,
  BrushName,
  LineCap,
  WobbleStyle,
  StrokeJoin,
  StrokePosition,
  AnchorName,
  AnchorRef,
  BoundingBox,
  EdgeInfo,
  GradientOptions,
  Texture,
  DisplaceOptions,
  BendOptions,
  TaperOptions,
  WarpOptions,
  TwistOptions,
  InflateOptions,
  OutlineOptions,
  ToShapeOptions,
  LineToShapeInput,
  OffsetOptions,
  Transformable,
} from './types.js';

export type { HatchOptions, HatchBounds } from './textures/hatch.js';
export type { StippleOptions, StippleGradient } from './textures/stipple.js';
export type { GritOptions } from './textures/grit.js';
