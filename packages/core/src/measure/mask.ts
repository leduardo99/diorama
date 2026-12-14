/**
 * Measuring a drawing in its pixels (CHK-03, D-34): the alpha mask of an RGBA image, the distance of each pixel to the edge of its
 * shape and the connected regions of the mask. Every function takes typed arrays and plain numbers and returns the same, so a check
 * built on them is a pure function of the picture, and none reads a pixel cell grid: a sheet is judged as the exporter wrote it, at
 * whatever scale it was written.
 */

/** A window of an RGBA image: its bytes row after row and its size. */
export interface Raster {
  /** RGBA, four bytes per pixel, row after row. */
  data: Uint8Array;
  width: number;
  height: number;
}

/** Copies a rectangle of an RGBA image into a `Raster` of its own, so the measures below never have to know the sheet around it. */
export function cropRgba(pixels: Uint8Array, imageWidth: number, x: number, y: number, width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * imageWidth + x) * 4;
    data.set(pixels.subarray(from, from + width * 4), row * width * 4);
  }
  return { data, width, height };
}

/** The pixels whose alpha is at least `cutoff` (0 to 255), as 1 in an array of one byte per pixel and 0 elsewhere. */
export function alphaMask(raster: Raster, cutoff = 128): Uint8Array {
  const mask = new Uint8Array(raster.width * raster.height);
  for (let i = 0; i < mask.length; i++) mask[i] = raster.data[i * 4 + 3] >= cutoff ? 1 : 0;
  return mask;
}

/**
 * The distance of each masked pixel to the nearest pixel outside the mask, in pixels, by the 3-4 chamfer transform (two passes, whole
 * numbers inside, divided by 3 at the end, so the result is the same on every machine). A pixel next to the mask's window counts as
 * next to the outside: a shape cut by its cell's border has an edge there. Pixels outside the mask are 0, a pixel on the edge is 1.
 */
export function distanceToEdge(mask: Uint8Array, width: number, height: number): Float32Array {
  const w = width + 2;
  const h = height + 2;
  const INF = 1 << 28;
  const d = new Int32Array(w * h);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) d[(y + 1) * w + x + 1] = mask[y * width + x] ? INF : 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i], d[i - 1] + 3, d[i - w] + 3, d[i - w - 1] + 4, d[i - w + 1] + 4);
    }
  }
  for (let y = h - 2; y >= 1; y--) {
    for (let x = w - 2; x >= 1; x--) {
      const i = y * w + x;
      if (d[i] === 0) continue;
      d[i] = Math.min(d[i], d[i + 1] + 3, d[i + w] + 3, d[i + w + 1] + 4, d[i + w - 1] + 4);
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = d[(y + 1) * w + x + 1] / 3;
  return out;
}

/** The connected regions of a mask. */
export interface Regions {
  /** The region of each pixel, from 1; 0 for a pixel outside the mask. */
  label: Int32Array;
  /** How many pixels each region has: `sizes[k - 1]` is the size of region `k`. */
  sizes: number[];
}

/** The 4-connected regions of a mask, numbered in the order a top-to-bottom, left-to-right scan meets them. */
export function connectedRegions(mask: Uint8Array, width: number, height: number): Regions {
  const label = new Int32Array(width * height);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start] !== 0) continue;
    const id = sizes.length + 1;
    let size = 0;
    label[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop() as number;
      size++;
      const x = at % width;
      const y = (at - x) / width;
      if (x > 0 && mask[at - 1] && label[at - 1] === 0) { label[at - 1] = id; stack.push(at - 1); }
      if (x < width - 1 && mask[at + 1] && label[at + 1] === 0) { label[at + 1] = id; stack.push(at + 1); }
      if (y > 0 && mask[at - width] && label[at - width] === 0) { label[at - width] = id; stack.push(at - width); }
      if (y < height - 1 && mask[at + width] && label[at + width] === 0) { label[at + width] = id; stack.push(at + width); }
    }
    sizes.push(size);
  }
  return { label, sizes };
}
