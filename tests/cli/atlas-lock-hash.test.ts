/**
 * LOCK-03 and PIX-03 (D-38, D-39): the atlas carries the hash of what the sheet read of the style lock, and a pixel output
 * carries `filter`, `displayScale` and `padding`. The hash is `sha256(canonicalJson({ version, reads }))`, and it must not
 * depend on the cache: a run with `--no-cache`, a miss and a hit write the same atlas bytes. Units only, with a fake session
 * and an injected disk: the real export is proved by the image gate (tests/gate/exports-manifest.json).
 */

import assert from 'node:assert/strict';
import { canonicalJson, sha256 } from '../../apps/cli/hashing.js';
import type { BackendOutput, BackendSession, RenderRequest } from '../../apps/cli/render/backend.js';
import { buildGroupAtlas } from '../../apps/cli/render/atlas.js';
import { createRenderCache, type CacheStore } from '../../apps/cli/render/cache.js';
import { createLockStamp, lockHashOfStamp } from '../../apps/cli/render/lock-hash.js';
import { renderSheet } from '../../apps/cli/render/render-sheet.js';
import { parseAtlas } from '@diorama/schema';

console.log('🧪 Checking the lock hash and the pixel fields of the atlas ...\n');

const encoder = new TextEncoder();
const lockText = (version: number, ink = '#111111') => JSON.stringify({ version, direction: 'painted', palette: { tokens: { ink }, ramps: {}, highlights: [] } });
/** A disk with these files; `list` names the entries of a folder like the node source reader does. */
const disk = (files: Record<string, string>) => ({
  read: async (rel: string) => (rel in files ? encoder.encode(files[rel]) : null),
  list: async (dir: string) => Object.keys(files).filter((rel) => rel.startsWith(`${dir}/`)).map((rel) => rel.slice(dir.length + 1)),
});
/** The lock source of a project `projects/p` on a disk with these files. */
const lockOf = (files: Record<string, string>) => {
  const { read, list } = disk(files);
  return createLockStamp(read, list, 'projects/p');
};
const request = (sheet = 'props/cube.ts'): RenderRequest => ({ project: 'p', sheet, options: {} });
const memoryStore = (): CacheStore => {
  const files = new Map<string, Uint8Array>();
  return {
    async read(rel) { return files.get(rel) ?? null; },
    async write(rel, data) { files.set(rel, typeof data === 'string' ? encoder.encode(data) : data); },
    async list(dir) { return [...files].filter(([rel]) => rel.startsWith(`${dir}/`) && !rel.slice(dir.length + 1).includes('/')).map(([rel, bytes]) => ({ name: rel.slice(dir.length + 1), bytes: bytes.length })); },
    async remove(rel) { files.delete(rel); },
  };
};
const KEY = 'a'.repeat(64);
const keyer = { sheetKey: async () => KEY, groupKey: async () => KEY };

/** A session that draws one image, or a two-frame sheet, and counts how often it is asked. */
function session(counter: { renders: number }, extra: Partial<BackendOutput> = {}, frames = 2): BackendSession {
  return {
    async render() {
      counter.renders++;
      return {
        image: encoder.encode('png'), format: 'png', scale: 1, reads: {},
        meta: { width: 32 * frames, height: 32, format: 'png', quality: 100, scale: 1, background: 'transparent', frameCount: frames, frameWidth: 32, frameHeight: 32, fps: 5, directionCount: 1, directionNames: ['S'], data: null },
        ...extra,
      };
    },
    async close() {},
  };
}

// Test 1: the stamp of a lock is its version and the whole-lock read; the hash is of both and ignores key order.
{
  const files = { 'projects/p/style.lock.json': lockText(1) };
  const stamp = await lockOf(files)();
  assert.ok(stamp, 'a project with a lock has a stamp');
  assert.equal(stamp.version, 1);
  assert.deepEqual(Object.keys(stamp.reads), ['*'], 'a Chromium sheet reads the whole lock');
  assert.equal(lockHashOfStamp(stamp), sha256(canonicalJson({ version: 1, reads: stamp.reads })), 'the hash is sha256 of canonical JSON of { version, reads }');
  assert.equal(lockHashOfStamp({ reads: stamp.reads, version: 1 }), lockHashOfStamp(stamp), 'the order of the keys does not matter');
  assert.notEqual(lockHashOfStamp({ ...stamp, version: 2 }), lockHashOfStamp(stamp), 'the version is part of it');
  const edited = await lockOf({ 'projects/p/style.lock.json': lockText(1, '#222222') })();
  assert.notEqual(lockHashOfStamp(edited!), lockHashOfStamp(stamp), 'an edited token changes it');
  assert.equal(await lockOf({ 'projects/p/src/theme.ts': '' })(), null, 'a project without a lock has no stamp');
  await assert.rejects(createLockStamp(async () => null, async () => ['style.lock.json'], 'projects/p')(), /cannot be read/, 'a lock that is there and cannot be read stops the pass');
}

// Test 2: a painted sheet's atlas gains only lockHash; hit, miss and no cache write the same atlas.
{
  const lock = lockOf({ 'projects/p/style.lock.json': lockText(1) });
  const stamp = (await lock())!;
  const expected = lockHashOfStamp(stamp);
  const counter = { renders: 0 };

  const bare = await renderSheet(session(counter), request(), undefined, lock);
  assert.equal(bare.atlas!.meta.lockHash, expected, 'without a cache the atlas still carries the hash');
  for (const absent of ['filter', 'displayScale', 'padding'] as const) assert.equal(absent in bare.atlas!.meta, false, `a painted sheet has no ${absent}`);

  const caching = { cache: createRenderCache(memoryStore()), keyer };
  const miss = await renderSheet(session(counter), request(), caching, lock);
  assert.equal(miss.cached, undefined);
  const hit = await renderSheet(session(counter), request(), caching, lock);
  assert.equal(hit.cached, true, 'the second call is served from the cache');
  assert.equal(JSON.stringify(miss.atlas), JSON.stringify(bare.atlas), 'a miss writes the atlas a run without a cache writes');
  assert.equal(JSON.stringify(hit.atlas), JSON.stringify(bare.atlas), 'a hit serves the same atlas, byte for byte');
  assert.ok(parseAtlas(JSON.stringify(hit.atlas), 'a.json').ok, 'and the strict schema accepts it');

  const none = await renderSheet(session(counter), request());
  assert.equal('lockHash' in none.atlas!.meta, false, 'a render with no lock source carries no hash');
  const noLock = await renderSheet(session(counter), request(), undefined, lockOf({}));
  assert.equal('lockHash' in noLock.atlas!.meta, false, 'a project with no lock carries no hash');
}

// Test 3: a pixel output (D-39) always has an atlas, with filter nearest and the integer scale and padding it reports; its hash is of what it read.
{
  const lock = lockOf({ 'projects/p/style.lock.json': lockText(1) });
  const counter = { renders: 0 };
  const reads = { 'token:ink': '#111111', 'pixel.size': '32' };
  const single = await renderSheet(session(counter, { pixel: { displayScale: 3, padding: 1 }, reads }, 1), request('props/gem.ts'), undefined, lock);
  assert.ok(single.atlas, 'one image from the pixel backend still has an atlas');
  const meta = single.atlas!.meta;
  assert.equal(meta.filter, 'nearest');
  assert.equal(meta.displayScale, 3);
  assert.equal(meta.padding, 1);
  assert.equal(meta.lockHash, lockHashOfStamp({ version: 1, reads }), 'the hash is of the reads the pixel render reported, not of the whole lock');
  assert.equal(single.pagesOwned, true);
  assert.ok(parseAtlas(JSON.stringify(single.atlas), 'gem.json').ok);

  const plain = await renderSheet(session(counter, {}, 1), request('props/gem.ts'), undefined, lock);
  assert.equal(plain.atlas, null, 'a Chromium sheet of one image keeps today\'s rule: no atlas');
}

// Test 4: a group atlas carries the hash too.
{
  const atlas = buildGroupAtlas(
    { image: encoder.encode('png'), format: 'png', scale: 1, reads: {}, meta: { width: 8, height: 4, gap: 0, mode: 'grid', cols: 2, rows: 1, frames: { a: { x: 0, y: 0, width: 4, height: 4 }, b: { x: 4, y: 0, width: 4, height: 4 } } } },
    { project: 'p', layout: 'grid', sheets: ['a.ts', 'b.ts'], options: {} } as never,
    'grid.png',
    'f'.repeat(64),
  );
  assert.equal(atlas.meta.lockHash, 'f'.repeat(64));
  assert.equal('lockHash' in buildGroupAtlas({ image: encoder.encode('png'), format: 'png', scale: 1, reads: {}, meta: { width: 8, height: 4, gap: 0, mode: 'grid', cols: 2, rows: 1, frames: {} } }, { project: 'p', layout: 'grid', sheets: ['a.ts'], options: {} } as never, 'grid.png').meta, false, 'no lock, no hash');
}

console.log('✅ lock hash and pixel atlas checks passed');
