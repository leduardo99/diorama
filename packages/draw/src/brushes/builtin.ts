/**
 * @diorama/draw - Built-in brushes, registered as a side effect of importing this module.
 *
 * Each is a thin `defineBrush` wrapper around an internal renderer, so a project's brush can `extends` any of
 * them: ribbon, clean, chalk, bristle. They take their colors and seeds as arguments and name no direction or
 * project, so any material or finish can draw with them. Noct's `sketch`, `double`, `profile`, `dashed` and `stamp`
 * are not ported: no volume texture and no ink line draws with them (D-42).
 */

import { renderRibbonStroke } from '../internal/renderers/ribbon.js';
import { renderChalkStroke } from '../internal/renderers/chalk.js';
import { renderBristleStroke } from '../internal/renderers/bristle.js';
import { brushRegistry } from '../internal/brush-registry.js';
import { defineBrush } from './define.js';

const ribbon = defineBrush({
  name: 'ribbon',
  doc: 'Expressive calligraphic vector stroke with subtle width variation and round/miter joins',
  params: {
    width: { default: 2, doc: 'Stroke width in pixels', min: 0.5 },
    color: { default: '#1c1714', doc: 'Stroke color (hex, rgb, rgba)' },
    caliperNoise: { default: 0.16, doc: 'Micro-caliper width jitter factor (0..0.4)' },
    taperEnd: { default: true, doc: 'Smoothly taper stroke tip' },
  },
  draw: ({ ctx, points }, p) => renderRibbonStroke(ctx, points, p),
});

const clean = defineBrush({
  name: 'clean',
  doc: 'Crisp uniform-width vector stroke without jitter or calligraphic variation',
  params: {
    width: { default: 2, doc: 'Stroke width in pixels', min: 0.5 },
    color: { default: '#1c1714', doc: 'Stroke color' },
  },
  draw: ({ ctx, points }, p) => renderRibbonStroke(ctx, points, p),
});

const chalk = defineBrush({
  name: 'chalk',
  doc: 'Dry-media chalk stroke with porous grain noise and organic edge erosion',
  params: {
    width: { default: 3.2, doc: 'Stroke width in pixels' },
    color: { default: '#1c1714', doc: 'Stroke color' },
    grain: { default: 0.5, doc: 'Grain noise frequency factor (0..1)' },
    intensity: { default: 1.0, doc: 'Pigment deposit intensity/pressure (0.5 to 2.0)' },
  },
  draw: ({ ctx, points, closed }, p) => renderChalkStroke(ctx, points, p, closed),
});

const bristle = defineBrush({
  name: 'bristle',
  doc: 'Multi-fiber dry brush stroke simulating traditional coarse horsehair brush marks',
  params: {
    width: { default: 3.0, doc: 'Overall stroke bundle width' },
    color: { default: '#1c1714', doc: 'Bristle color' },
    bristles: { default: 5, doc: 'Number of independent bristle fibers', min: 2, max: 12 },
  },
  draw: ({ ctx, points, closed }, p) => renderBristleStroke(ctx, points, p, closed),
});

brushRegistry.markBuiltins();

/** The built-in brush factories: `brushes.chalk({ width: 3, color })` returns a StrokeStyle. */
export const brushes = { ribbon, clean, chalk, bristle };
