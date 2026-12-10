/**
 * Compares two renders of a sheet: how many pixels differ and by how much, whether the atlas matches, and a side-by-side
 * image for the eye (plan 01-14 holds the person's judgement of it). Pixels are compared as decoded RGBA, so the PNG
 * encoder that wrote them does not matter; two pixels with alpha 0 on both sides are equal whatever their colour.
 */

import { existsSync, readFileSync } from 'node:fs';
import { canonicalJson, hashPixels } from '../../apps/cli/sheet-hash.js';
import { type Decoded, decodePng, encodePng } from '../../apps/cli/png.js';

export interface PixelComparison {
  /** `<w>x<h>` of each side; when they differ nothing else is meaningful and `sizeMismatch` is true. */
  sizeA: string;
  sizeB: string;
  sizeMismatch: boolean;
  /** Pixels that differ in any channel (a transparent pixel on both sides never counts). */
  differingPixels: number;
  /** differingPixels over every pixel of the sheet. */
  differingShare: number;
  /** differingPixels over the pixels that are drawn (alpha above 0) on either side: the share that matters for sprites. */
  differingOfDrawnShare: number;
  drawnPixels: number;
  /** The largest difference in any one channel, 0 to 255. */
  maxDelta: number;
  /** Differing pixels whose largest channel delta is at most 2, at most 8 and above 32: how the differences are spread. */
  deltaBuckets: { upTo2: number; upTo8: number; above32: number };
  /** sha256 of `<w>x<h>:` plus the decoded RGBA, the hash scripts/manifest.ts uses. */
  hashA: string;
  hashB: string;
}

function rgba(image: Decoded): Buffer {
  if (image.channels === 4) return image.pixels;
  const out = Buffer.alloc(image.width * image.height * 4);
  for (let i = 0, j = 0; i < image.pixels.length; i += 3, j += 4) {
    out[j] = image.pixels[i];
    out[j + 1] = image.pixels[i + 1];
    out[j + 2] = image.pixels[i + 2];
    out[j + 3] = 255;
  }
  return out;
}

const share = (part: number, whole: number): number => (whole === 0 ? 0 : Number((part / whole).toPrecision(6)));

export function comparePng(a: Buffer, b: Buffer): PixelComparison {
  const imageA = decodePng(a);
  const imageB = decodePng(b);
  const hashA = hashPixels(a).pixels;
  const hashB = hashPixels(b).pixels;
  const sizeA = `${imageA.width}x${imageA.height}`;
  const sizeB = `${imageB.width}x${imageB.height}`;
  if (sizeA !== sizeB) {
    return {
      sizeA, sizeB, sizeMismatch: true, differingPixels: 0, differingShare: 1, differingOfDrawnShare: 1, drawnPixels: 0, maxDelta: 255,
      deltaBuckets: { upTo2: 0, upTo8: 0, above32: 0 }, hashA, hashB,
    };
  }
  const pa = rgba(imageA);
  const pb = rgba(imageB);
  const total = imageA.width * imageA.height;
  let differing = 0;
  let drawn = 0;
  let maxDelta = 0;
  const buckets = { upTo2: 0, upTo8: 0, above32: 0 };
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const alphaA = pa[o + 3];
    const alphaB = pb[o + 3];
    if (alphaA > 0 || alphaB > 0) drawn++;
    if (alphaA === 0 && alphaB === 0) continue;
    const delta = Math.max(Math.abs(pa[o] - pb[o]), Math.abs(pa[o + 1] - pb[o + 1]), Math.abs(pa[o + 2] - pb[o + 2]), Math.abs(alphaA - alphaB));
    if (delta === 0) continue;
    differing++;
    if (delta > maxDelta) maxDelta = delta;
    if (delta <= 2) buckets.upTo2++;
    if (delta <= 8) buckets.upTo8++;
    if (delta > 32) buckets.above32++;
  }
  return {
    sizeA, sizeB, sizeMismatch: false, differingPixels: differing, differingShare: share(differing, total),
    differingOfDrawnShare: share(differing, drawn), drawnPixels: drawn, maxDelta, deltaBuckets: buckets, hashA, hashB,
  };
}

/** Does the atlas next to each render say the same? Missing on both sides counts as the same (a sheet without an atlas). */
export function compareAtlas(fileA: string, fileB: string): { match: boolean; hasAtlas: boolean; hashA: string | null; hashB: string | null } {
  const read = (file: string): string | null => (existsSync(file) ? canonicalJson(JSON.parse(readFileSync(file, 'utf8'))) : null);
  const a = read(fileA);
  const b = read(fileB);
  return { match: a === b, hasAtlas: a !== null || b !== null, hashA: a, hashB: b };
}

// --- the side-by-side image ---------------------------------------------------------------------------------------------

const BACKGROUND = [58, 58, 64] as const;
const DIFF_BACKGROUND = [24, 24, 28] as const;
const GAP = 8;

/**
 * Left the first render, right the second, and a third panel where every differing pixel is magenta over a dim copy of
 * the first render. Transparent pixels show a flat dark grey, so a sprite's own colours are not mistaken for the page.
 * A sheet wider than it is tall (a strip of frames) stacks its panels instead, so the image stays a size a viewer opens.
 * Sizes that differ get no third panel: the two sheets are laid out as they are.
 */
export function sideBySide(a: Buffer, b: Buffer): { png: Buffer; layout: 'row' | 'column'; width: number; height: number } {
  const imageA = decodePng(a);
  const imageB = decodePng(b);
  const pa = rgba(imageA);
  const pb = rgba(imageB);
  const same = imageA.width === imageB.width && imageA.height === imageB.height;
  const panels = same ? 3 : 2;
  const w = Math.max(imageA.width, imageB.width);
  const h = Math.max(imageA.height, imageB.height);
  const layout = w > h * 1.5 ? 'column' : 'row';
  const width = layout === 'row' ? w * panels + GAP * (panels - 1) : w;
  const height = layout === 'row' ? h : h * panels + GAP * (panels - 1);
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 255;
    out[i + 1] = 255;
    out[i + 2] = 255;
    out[i + 3] = 255;
  }
  const at = (panel: number) => (layout === 'row' ? { x: panel * (w + GAP), y: 0 } : { x: 0, y: panel * (h + GAP) });
  const put = (panel: number, image: Decoded, pixels: Buffer, background: readonly number[], pixel?: (x: number, y: number, o: number) => number[] | null) => {
    const origin = at(panel);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const target = ((origin.y + y) * width + origin.x + x) * 4;
        let colour: number[] = [...background];
        if (x < image.width && y < image.height) {
          const o = (y * image.width + x) * 4;
          const special = pixel?.(x, y, o);
          if (special) colour = special;
          else {
            const alpha = pixels[o + 3] / 255;
            colour = [0, 1, 2].map((c) => Math.round(pixels[o + c] * alpha + background[c] * (1 - alpha)));
          }
        }
        out[target] = colour[0];
        out[target + 1] = colour[1];
        out[target + 2] = colour[2];
      }
    }
  };
  put(0, imageA, pa, BACKGROUND);
  put(1, imageB, pb, BACKGROUND);
  if (same) {
    put(2, imageA, pa, DIFF_BACKGROUND, (x, y, o) => {
      const alphaA = pa[o + 3];
      const alphaB = pb[o + 3];
      if (alphaA === 0 && alphaB === 0) return null;
      const differs = pa[o] !== pb[o] || pa[o + 1] !== pb[o + 1] || pa[o + 2] !== pb[o + 2] || alphaA !== alphaB;
      if (differs) return [255, 0, 255];
      const dim = 0.3;
      return [0, 1, 2].map((c) => Math.round(pa[o + c] * dim + DIFF_BACKGROUND[c] * (1 - dim)));
    });
  }
  return { png: encodePng(width, height, out, { filter: 'adaptive', level: 6 }), layout, width, height };
}
