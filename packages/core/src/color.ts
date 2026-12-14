/**
 * Color Utilities for Diorama
 * 
 * Deterministic color manipulation (opacity/alpha, lightening, darkening, interpolation)
 * allowing coding agents to derive tonal variations and transparent states from theme tokens (src/theme.ts)
 * without violating the "No Hardcoded Styling" rule.
 */

export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * Parses hex (#rgb, #rrggbb, #rrggbbaa) or rgb/rgba strings into { r, g, b, a }.
 */
export function parseColor(color: string): RGBA {
  const c = color.trim().toLowerCase();
  if (c.startsWith('#')) {
    const hex = c.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (hex.length === 4) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: parseInt(hex[3] + hex[3], 16) / 255,
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
    if (hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: parseInt(hex.slice(6, 8), 16) / 255,
      };
    }
  }

  const rgbMatch = c.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (rgbMatch) {
    return {
      r: Math.round(Number(rgbMatch[1])),
      g: Math.round(Number(rgbMatch[2])),
      b: Math.round(Number(rgbMatch[3])),
      a: rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1,
    };
  }

  // Fallback for named colors or unrecognized values
  return { r: 0, g: 0, b: 0, a: 1 };
}

/**
 * Derives an RGBA color string with the specified opacity (0.0 to 1.0).
 * 
 * @example
 * alpha(PALETTE.accent, 0.4) // 'rgba(230, 80, 40, 0.4)'
 */
export function alpha(color: string, opacity: number): string {
  const { r, g, b } = parseColor(color);
  const a = Math.max(0, Math.min(1, opacity));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Linearly interpolates between two colors (hex or rgb/rgba).
 * `t` is clamped between 0 and 1.
 */
export function lerpColor(colorA: string, colorB: string, t: number): string {
  const a = parseColor(colorA);
  const b = parseColor(colorB);
  const clampedT = Math.max(0, Math.min(1, t));
  const r = Math.round(a.r + (b.r - a.r) * clampedT);
  const g = Math.round(a.g + (b.g - a.g) * clampedT);
  const bl = Math.round(a.b + (b.b - a.b) * clampedT);
  const alphaVal = a.a + (b.a - a.a) * clampedT;
  return alphaVal < 1 ? `rgba(${r}, ${g}, ${bl}, ${alphaVal.toFixed(3)})` : `rgb(${r}, ${g}, ${bl})`;
}

/** A color in OKLab: `L` is perceived lightness from 0 (black) to 1 (white), `a` and `b` the green-red and blue-yellow axes. */
export interface Oklab {
  L: number;
  a: number;
  b: number;
}

/** One sRGB channel (0 to 255) as a linear light value. */
function linearChannel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * A `#rgb` or `#rrggbb` color in OKLab (the matrices published at bottosson.github.io/posts/oklab/). Palette import and
 * the checks use it to order a ramp by lightness and to measure how far apart two colors look; no render decision reads it,
 * so a drawing never depends on it. Throws on text that is not a hex color.
 */
export function hexToOklab(hex: string): Oklab {
  const text = hex.trim().toLowerCase();
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(text)) throw new Error(`color: "${hex}" is not a #rgb or #rrggbb color`);
  const { r, g, b } = parseColor(text);
  return rgbToOklab(r, g, b);
}

/**
 * An sRGB color given as three channels from 0 to 255, in OKLab: what `hexToOklab` computes, for code that reads pixels (the measure
 * core) and cannot afford to build a hex string for each one.
 */
export function rgbToOklab(r: number, g: number, b: number): Oklab {
  const lr = linearChannel(r);
  const lg = linearChannel(g);
  const lb = linearChannel(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** The straight distance between two OKLab colors: 0 for the same color, about 1 between black and white. */
export function oklabDistance(p: Oklab, q: Oklab): number {
  return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
}
