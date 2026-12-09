import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { encodePng } from '../../tools/png.js';

console.log('🧪 Checking the export manifest ...\n');

const root = mkdtempSync(join(tmpdir(), 'diorama-manifest-'));

/** An RGBA image of one flat colour, with `dot` set to white when given (an `[x, y]` pixel). */
const image = (w: number, h: number, color: [number, number, number, number], dot?: [number, number]): Buffer => {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set(color, i * 4);
  if (dot) rgba.set([255, 255, 255, 255], (dot[1] * w + dot[0]) * 4);
  return encodePng(w, h, rgba);
};
const put = (dir: string, file: string, body: string | Buffer) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), body);
};
/** Two sheets, one at the top of the folder and one below a directory. */
const makeAssets = (name: string): string => {
  const dir = join(root, name);
  put(dir, 'a.png', image(4, 4, [10, 20, 30, 255]));
  put(dir, 'a.json', '{"frames":{"x":{"w":4,"h":4}},"meta":{"scale":1}}');
  put(dir, 'dir/b.png', image(2, 2, [200, 100, 50, 255]));
  put(dir, 'dir/b.json', '{"frames":{"y":{"w":2,"h":2}}}');
  return dir;
};
const run = (...args: string[]) => spawnSync('npx', ['tsx', 'scripts/manifest.ts', ...args], { encoding: 'utf8' });
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

try {
  // Tests 1-3: write, check, catch one changed pixel.
  const assets = makeAssets('assets');
  const manifest = join(root, 'manifest.json');
  const corrected = join(root, 'corrected.json');

  let r = run('write', '--set', `sample=${assets}`, '--out', manifest);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const written = read(manifest);
  assert.equal(written.version, 1);
  assert.ok(written.sets.sample.a, 'a sheet at the top of the folder is keyed by its name');
  assert.ok(written.sets.sample['dir/b'], 'a sheet below a directory is keyed by its path with /');
  assert.match(written.sets.sample.a.pixels, /^[0-9a-f]{64}$/);
  assert.match(written.sets.sample.a.atlas, /^[0-9a-f]{64}$/);
  assert.equal(written.sets.sample.a.size, '4x4');

  r = run('check', '--set', `sample=${assets}`, '--manifest', manifest, '--out', corrected);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /The manifest matches\./);

  put(assets, 'a.png', image(4, 4, [10, 20, 30, 255], [1, 1]));
  r = run('check', '--set', `sample=${assets}`, '--manifest', manifest, '--out', corrected);
  assert.equal(r.status, 1, 'one changed pixel fails the check');
  assert.match(r.stdout, /changed: 1\n\s+a\b/, 'the changed sheet is named under "changed"');
  assert.doesNotMatch(r.stdout, /dir\/b/, 'a sheet that did not change is not listed');
  const fixed = read(corrected);
  assert.notEqual(fixed.sets.sample.a.pixels, written.sets.sample.a.pixels, 'the corrected manifest holds the new hash');
  assert.equal(fixed.sets.sample['dir/b'].pixels, written.sets.sample['dir/b'].pixels, 'and keeps the old hash of the rest');
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('✅ export manifest checks passed');
