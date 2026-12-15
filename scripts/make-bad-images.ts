/**
 * Writes the bad images of the exact volume rules the engine cannot break (D-25): PNGs as an outside tool could make them, each breaking rules of the volume
 * direction and nothing else, to be judged by `npm run check -- tests/fixtures/volume-bad --image <png> --normal <png>`.
 *
 *   tsx scripts/make-bad-images.ts
 *
 * They are inputs, not exports: the engine's own normal pass writes unit normals that face the viewer and the neutral normal outside the picture, so no sheet it
 * exports can show LT-06 failing. The color image is one flat tone (a disc of a token of the fixture's lock), so the heuristic checks find nothing in it and the findings
 * are the normal map's alone. The PNGs are written with the repository's own writer (apps/cli/png.ts) from fixed numbers: no clock and no randomness, so running the
 * script again gives the same bytes, and `git diff --exit-code tests/fixtures/volume-bad-images` after a run proves the committed files are what it makes.
 * tests/fixtures/volume-bad-expected.json lists the findings each image must raise.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseStyleLock } from '@diorama/schema';
import { parseColor } from '@diorama/core/color';
import { encodePng } from '../apps/cli/png.js';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'tests/fixtures/volume-bad-images');
const LOCK = join(ROOT, 'tests/fixtures/volume-bad/style.lock.json');

/** A token of the fixture's lock, read through the lock schema, as red, green and blue bytes. */
function color(name: string): [number, number, number] {
  const parsed = parseStyleLock(readFileSync(LOCK, 'utf8'), 'tests/fixtures/volume-bad/style.lock.json');
  if (!parsed.ok) throw new Error(parsed.lines.join('\n'));
  const hex = parsed.value.palette.tokens[name];
  if (!hex) throw new Error(`the lock of tests/fixtures/volume-bad has no token "${name}"`);
  const { r, g, b } = parseColor(hex);
  return [r, g, b];
}

/** The bytes of a normal, `(n * 0.5 + 0.5) * 255`. */
const bytesOf = (nx: number, ny: number, nz: number): [number, number, number] => [nx, ny, nz].map(value => Math.round((value * 0.5 + 0.5) * 255)) as [number, number, number];

mkdirSync(OUT, { recursive: true });

/**
 * LT-06: a 64 x 64 sheet with one disc, and the normal map of a sphere over it with two faults, so two findings and nothing else. In the lower right quarter of the middle the
 * normals are halved (length 0.5, not a unit vector); on a ring near the rim they face away (unit length, z below 0). The rest is a sphere's normals, with the neutral
 * normal outside the disc.
 */
{
  const size = 64;
  const c = (size - 1) / 2;
  const radius = 28;
  const fill = color('stone');
  const rgba = Buffer.alloc(size * size * 4);
  const normal = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      const r = Math.hypot(x - c, y - c);
      if (r > radius) {
        normal.set([128, 128, 255, 255], at);
        continue;
      }
      rgba.set([...fill, 255], at);
      const sx = (x - c) / (radius + 2);
      const sy = -(y - c) / (radius + 2);
      const sz = Math.sqrt(1 - sx * sx - sy * sy);
      let n: [number, number, number] = [sx, sy, sz];
      if (x > c && y > c && r < 18) n = [sx / 2, sy / 2, sz / 2];
      else if (r >= 22 && r < 26) n = [sx, sy, -sz];
      normal.set([...bytesOf(...n), 255], at);
    }
  }
  writeFileSync(join(OUT, 'bent-normals.color.png'), encodePng(size, size, rgba));
  writeFileSync(join(OUT, 'bent-normals.png'), encodePng(size, size, normal));
}
