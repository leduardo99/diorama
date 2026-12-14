/**
 * Lightness and the fits a check needs (CHK-03, D-34): OKLab lightness of a pixel, the correlation of two series, a plane fitted to
 * a lightness field (light that comes from one side) and a radial fit about a centre (light that depends only on how far from the
 * middle a pixel is). All of it is plain arithmetic on arrays, in a fixed order, so it gives the same numbers on every machine.
 */

import { rgbToOklab } from '../color.js';

/** The perceived lightness (OKLab `L`, 0 black to 1 white) of an sRGB pixel given as three channels from 0 to 255. */
export function lightnessOf(r: number, g: number, b: number): number {
  return rgbToOklab(r, g, b).L;
}

/** The Pearson correlation of two series of the same length: from -1 to 1, and 0 when either one does not vary (it has no direction to correlate). */
export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  if (n === 0 || b.length !== n) return 0;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) { meanA += a[i]; meanB += b[i]; }
  meanA /= n;
  meanB /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  if (saa === 0 || sbb === 0) return 0;
  return sab / Math.sqrt(saa * sbb);
}

/** A least-squares plane `value = ax * x + ay * y + c`, with the share of the values' variance it explains (`r2`, 0 to 1). */
export interface PlaneFit {
  ax: number;
  ay: number;
  c: number;
  r2: number;
}

/** Fits a plane to values at points; a set that does not vary, or whose points lie on a line, gets the flat or the one-direction plane that fits best. */
export function fitPlane(xs: ArrayLike<number>, ys: ArrayLike<number>, values: ArrayLike<number>): PlaneFit {
  const n = values.length;
  let mx = 0;
  let my = 0;
  let mv = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; mv += values[i]; }
  mx /= n;
  my /= n;
  mv /= n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let sxv = 0;
  let syv = 0;
  let svv = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    const dv = values[i] - mv;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxv += dx * dv; syv += dy * dv; svv += dv * dv;
  }
  const det = sxx * syy - sxy * sxy;
  let ax = 0;
  let ay = 0;
  if (det > 1e-9 * sxx * syy) {
    ax = (sxv * syy - syv * sxy) / det;
    ay = (syv * sxx - sxv * sxy) / det;
  } else if (sxx > 0) ax = sxv / sxx;
  else if (syy > 0) ay = syv / syy;
  const explained = ax * sxv + ay * syv;
  return { ax, ay, c: mv - ax * mx - ay * my, r2: svv === 0 ? 0 : Math.max(0, Math.min(1, explained / svv)) };
}

/** A radial fit `value = intercept + slope * distance from the centre`, with the share of variance it explains. */
export interface RadialFit {
  slope: number;
  intercept: number;
  r2: number;
}

/** Fits value against the distance of each point from `(cx, cy)`: the model of a shading that depends on the distance from the middle and on nothing else. */
export function fitRadial(xs: ArrayLike<number>, ys: ArrayLike<number>, values: ArrayLike<number>, cx: number, cy: number): RadialFit {
  const n = values.length;
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) r[i] = Math.hypot(xs[i] - cx, ys[i] - cy);
  let mr = 0;
  let mv = 0;
  for (let i = 0; i < n; i++) { mr += r[i]; mv += values[i]; }
  mr /= n;
  mv /= n;
  let srr = 0;
  let srv = 0;
  let svv = 0;
  for (let i = 0; i < n; i++) {
    const dr = r[i] - mr;
    const dv = values[i] - mv;
    srr += dr * dr; srv += dr * dv; svv += dv * dv;
  }
  const slope = srr === 0 ? 0 : srv / srr;
  return { slope, intercept: mv - slope * mr, r2: svv === 0 || srr === 0 ? 0 : Math.max(0, Math.min(1, (srv * srv) / (srr * svv))) };
}
