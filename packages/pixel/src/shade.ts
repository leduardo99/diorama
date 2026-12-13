/**
 * Shading by normal (D-11): a ramp step for each pixel of a region, picked from the way the surface there faces against the
 * project's light. The helper takes a normal, never a distance to the edge: shading that gets lighter toward the middle of a shape and
 * darker toward its rim ("pillow shading") is exactly what distance gives, and it ignores where the light is. An agent can still shade
 * by hand with ramp tokens; this is the helper for the common case.
 *
 * Everything past the normal is integer arithmetic: the normal is quantized to whole numbers, the light is one of eight directions
 * raised by a fixed height, and the step is the largest whole number of ramp steps whose square fits under the squared dot product.
 */

import type { IndexedBuffer } from './buffer.js';
import { lightStep, type LightSource } from './light.js';

/** The way a surface faces: x to the right, y down the screen, z toward the viewer. Only its direction counts, not its length. */
export interface Normal {
  x: number;
  y: number;
  z: number;
}

/** What gives the normal of the pixel at `(x, y)` in buffer coordinates, for example the normal of a sphere or of a flat top face. */
export type NormalAt = (x: number, y: number) => Normal;

/** A box of the buffer: `[x, x + w)` by `[y, y + h)`. The part outside the buffer is left out. */
export interface ShadeRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a normal is quantized to: each component is scaled so the largest has this size, then rounded. */
const QUANTUM = 16;

/** How high the light stands, against 2 of reach on the screen: 3 puts it about 40 degrees above the ground. */
const LIGHT_HEIGHT = 3;

const whole = (name: string, value: number): number => {
  if (!Number.isInteger(value)) throw new Error(`pixel: shadeByNormal: ${name} must be a whole number, got ${value}`);
  return value;
};

/**
 * Repaints the pixels of `region` that are not clear with a step of `ramp` (palette indices, dark to light): the more a pixel's
 * normal faces the light, the lighter its step, and one that faces across or away from it takes the darkest. The light is one of
 * eight directions, a vector reduced to the nearest. The clear pixels are left as they are, so draw the shape first and shade it.
 */
export function shadeByNormal(buffer: IndexedBuffer, region: ShadeRegion, normal: NormalAt, ramp: ReadonlyArray<number>, light: LightSource | undefined): void {
  if (ramp.length === 0 || ramp.some((index) => !Number.isInteger(index) || index < 1 || index > 255)) throw new Error('pixel: shadeByNormal: the ramp is a list of palette indices from 1 to 255, dark to light, at least one');
  const x0 = Math.max(0, whole('region.x', region.x));
  const y0 = Math.max(0, whole('region.y', region.y));
  const x1 = Math.min(buffer.width, whole('region.x', region.x) + whole('region.w', region.w));
  const y1 = Math.min(buffer.height, whole('region.y', region.y) + whole('region.h', region.h));
  const [dx, dy] = lightStep(light);
  const lx = 2 * dx;
  const ly = 2 * dy;
  const lz = LIGHT_HEIGHT;
  const lightSquared = lx * lx + ly * ly + lz * lz;
  const steps = ramp.length;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (buffer.data[y * buffer.width + x] === 0) continue;
      const n = normal(x, y);
      const largest = Math.max(Math.abs(n?.x), Math.abs(n?.y), Math.abs(n?.z));
      if (!Number.isFinite(largest) || largest === 0) throw new Error(`pixel: shadeByNormal: the normal at (${x}, ${y}) is (${String(n?.x)}, ${String(n?.y)}, ${String(n?.z)}): it needs finite numbers and a length above 0`);
      const qx = Math.round((n.x * QUANTUM) / largest);
      const qy = Math.round((n.y * QUANTUM) / largest);
      const qz = Math.round((n.z * QUANTUM) / largest);
      const dot = qx * lx + qy * ly + qz * lz;
      let step = 0;
      if (dot > 0) {
        // The largest k with k / steps <= dot / (|normal| * |light|), compared as squares so no root is taken.
        const reach = dot * dot;
        const scale = (qx * qx + qy * qy + qz * qz) * lightSquared;
        for (let k = steps - 1; k > 0; k--) {
          if (k * k * scale <= reach * steps * steps) {
            step = k;
            break;
          }
        }
      }
      buffer.data[y * buffer.width + x] = ramp[step];
    }
  }
}
