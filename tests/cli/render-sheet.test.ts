/**
 * REND-01: every sheet the exporter writes comes from one entry point, `renderSheet(session, request)`
 * (apps/cli/render/render-sheet.ts): the backend renders and returns bytes, `buildAtlas` assembles the atlas, the
 * post-process trims, and `writeRenderedSheet` writes. Chromium is the first backend. This test holds the refactor to
 * "no image changes": the bytes `renderSheet` returns are the bytes the export writes, and the atlas is the same.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { renderGroupRequestSchema, renderRequestSchema, validate } from '@diorama/schema';
import { findProject } from '../../apps/cli/project.js';
import { chromiumBackend } from '../../apps/cli/render/backends/chromium.js';
import { createLockStamp } from '../../apps/cli/render/lock-hash.js';
import { nodeSourceReader } from '../../apps/cli/render/node-store.js';
import { renderGroup, renderSheet } from '../../apps/cli/render/render-sheet.js';
import { groupTarget } from '../../apps/cli/render/write.js';
import { hashAssets, hashPixels } from '../../apps/cli/sheet-hash.js';

console.log('🧪 Checking renderSheet ...\n');

const ROOT = resolve('.');
const SPEC = 'tests/fixtures/primitives';
const ref = findProject(SPEC, ROOT);
assert.ok(ref, `findProject("${SPEC}") must resolve the fixtures project`);

/** Runs the real export command on a project (the fixtures by default); the files it writes are what renderSheet is compared with. */
function npmExport(args: string[], project = SPEC, env: Record<string, string> = {}): { status: number | null; output: string } {
  const run = spawnSync('npm', ['run', '--silent', 'export', '--', project, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined, ...env }, shell: process.platform === 'win32' });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

const created: string[] = [];
/** A throwaway project of projects/ with these sheets (`sheets/<path>` to its source). Removed when the test ends. */
function makeProject(name: string, sheets: Record<string, string>): { name: string; dir: string } {
  const dir = resolve('projects', name);
  created.push(dir);
  for (const [path, source] of Object.entries(sheets)) {
    const file = join(dir, 'sheets', path);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, source, 'utf8');
  }
  mkdirSync(join(dir, 'sheets'), { recursive: true });
  return { name, dir };
}

/** A sheet of `frames` frames (an atlas is written when there are more than one) drawing a solid square. */
const square = (frames: number) => `import { defineAsset } from '@diorama/core';
export default defineAsset({
  width: 32,
  height: 32,
  frames: ${frames},
  render({ ctx }) {
    ctx.fillStyle = '#336699';
    ctx.fillRect(4, 4, 24, 24);
  },
});
`;

// Test 1: the bytes renderSheet returns for props/cube hash like the PNG the export writes, and the atlas is the same.
{
  const exported = npmExport([]);
  assert.equal(exported.status, 0, `the export must exit 0:\n${exported.output}`);

  const backend = chromiumBackend({ rootDir: ROOT });
  try {
    const session = await backend.open({ dir: ref.rel, name: ref.name });
    try {
      const sources = nodeSourceReader(ROOT);
      const rendered = await renderSheet(session, { project: ref.name, sheet: 'props/cube.ts', options: {} }, undefined, createLockStamp(sources.read, sources.list, ref.rel));
      const written = readFileSync(resolve(ref.dir, 'assets/props/cube.png'));
      assert.equal(rendered.pages.length, 1, 'an untrimmed sheet is one page');
      assert.deepEqual(hashPixels(Buffer.from(rendered.pages[0])), hashPixels(written), 'the returned pixels are the written pixels');
      assert.ok(Buffer.from(rendered.pages[0]).equals(written), 'the returned bytes are the written bytes');
      const atlas = JSON.parse(readFileSync(resolve(ref.dir, 'assets/props/cube.json'), 'utf8'));
      assert.deepEqual(JSON.parse(JSON.stringify(rendered.atlas)), atlas, 'the returned atlas is the written atlas');
      assert.deepEqual(Object.keys(rendered.reads), [], 'a Chromium sheet reports no reads of its own: the pipeline stamps the lock');
    } finally {
      await session.close();
    }
  } finally {
    await backend.close();
  }
}

try {
  mkdirSync(resolve('projects'), { recursive: true });

  // Test 2 (adjacency): two sheets with byte-identical source and different paths are two images and two atlases.
  {
    const twins = makeProject(`zz-render-${process.pid}`, { 'props/a.ts': square(2), 'props/b.ts': square(2) });
    const run = npmExport(['--force'], `projects/${twins.name}`);
    assert.equal(run.status, 0, `the export must exit 0:\n${run.output}`);
    for (const id of ['a', 'b']) {
      assert.ok(existsSync(join(twins.dir, `assets/props/${id}.png`)), `props/${id}.png is written`);
      const atlas = JSON.parse(readFileSync(join(twins.dir, `assets/props/${id}.json`), 'utf8'));
      assert.equal(atlas.meta.image, `${id}.png`, `props/${id}.json names its own image: sheets are keyed by path, never merged`);
    }
  }

  // Test 3 (empty): no sheets is exit 0 and nothing to do, and no browser is launched (none can be: the browser folder is empty).
  {
    const none = makeProject(`zz-render-${process.pid}-empty`, {});
    const noBrowsers = mkdtempSync(join(tmpdir(), 'diorama-no-browsers-'));
    created.push(noBrowsers);
    const run = npmExport([], `projects/${none.name}`, { PLAYWRIGHT_BROWSERS_PATH: noBrowsers });
    assert.equal(run.status, 0, `an export with no sheets exits 0:\n${run.output}`);
    assert.ok(/nothing to export/i.test(run.output), `it says there is nothing to export:\n${run.output}`);
    assert.ok(!/Type check/.test(run.output), 'it runs no type check');
    const idle = chromiumBackend({ rootDir: ROOT });
    assert.equal(idle.started, false, 'a backend nobody opened has started neither Vite nor Chromium');
    assert.deepEqual(idle.timings, { server: 0, browser: 0 });
    assert.match(await idle.version(), /^chromium \d+\./, 'the backend names its Chromium');
    assert.equal(idle.started, false, 'asking the version starts nothing either');
    await idle.close();
  }

  // Test 4 (zero frames): a sheet that declares no frame fails by name, and its sibling is still written.
  {
    const mixed = makeProject(`zz-render-${process.pid}-zero`, { 'props/ok.ts': square(2), 'props/zero.ts': square(0) });
    const run = npmExport(['--force'], `projects/${mixed.name}`);
    assert.notEqual(run.status, 0, 'a failed sheet makes the export exit non-zero');
    assert.ok(/props\/zero FAILED: .*props\/zero\.ts.*frames/s.test(run.output), `the failure names the sheet and says why:\n${run.output}`);
    assert.ok(existsSync(join(mixed.dir, 'assets/props/ok.png')) && existsSync(join(mixed.dir, 'assets/props/ok.json')), 'the other sheet is exported');
    assert.ok(!existsSync(join(mixed.dir, 'assets/props/zero.png')), 'the failed sheet leaves no image');
  }

  // Test 5 (ordering): the files and every atlas's frame order are the same with one lane and with three.
  {
    const assets = resolve(ref.dir, 'assets');
    const atlases = () => ['props/cube', 'props/ramp', 'characters/figure/idle'].map(key => readFileSync(join(assets, `${key}.json`), 'utf8'));
    assert.equal(npmExport(['--jobs', '1']).status, 0, 'export with --jobs 1');
    const one = { hashes: hashAssets(assets), atlases: atlases() };
    assert.equal(npmExport(['--jobs', '3']).status, 0, 'export with --jobs 3');
    const three = { hashes: hashAssets(assets), atlases: atlases() };
    assert.deepEqual(three.hashes, one.hashes, 'every sheet hashes the same with --jobs 1 and --jobs 3');
    assert.deepEqual(three.atlases, one.atlases, 'every atlas is the same text, frames in the same order');
  }

  // Test 6 (group): a --grid sheet comes from renderGroup, and the bytes it returns are the bytes the export writes.
  {
    const run = npmExport(['props/', '--grid', '--gap=4']);
    assert.equal(run.status, 0, `the group export must exit 0:\n${run.output}`);
    const backend = chromiumBackend({ rootDir: ROOT });
    try {
      const session = await backend.open({ dir: ref.rel, name: ref.name });
      try {
        const request = { project: ref.name, sheets: ['props/cube.ts', 'props/finish-wall.ts', 'props/ramp.ts', 'props/sphere.ts'], layout: 'grid' as const, gap: 4, folder: 'props/' };
        const checked = validate(request, renderGroupRequestSchema);
        assert.ok(checked.ok, 'the group request fits its schema');
        const sources = nodeSourceReader(ROOT);
        const rendered = await renderGroup(session, checked.value, undefined, createLockStamp(sources.read, sources.list, ref.rel));
        const { outRelBase } = groupTarget(checked.value, rendered.format);
        assert.equal(outRelBase, 'props/props-grid');
        const written = readFileSync(resolve(ref.dir, 'assets', `${outRelBase}.png`));
        assert.ok(Buffer.from(rendered.pages[0]).equals(written), 'the returned group bytes are the written bytes');
        assert.deepEqual(JSON.parse(JSON.stringify(rendered.atlas)), JSON.parse(readFileSync(resolve(ref.dir, 'assets', `${outRelBase}.json`), 'utf8')), 'the returned group atlas is the written one');
      } finally {
        await session.close();
      }
    } finally {
      await backend.close();
    }
  }

  // Test 7 (requests): the schemas are strict and say what is wrong.
  {
    assert.ok(validate({ project: 'p', sheet: 'a.ts', options: { scale: 2, trim: true, maxPage: 1024 } }, renderRequestSchema).ok, 'a plain request fits');
    for (const bad of [
      { project: 'p', sheet: 'a.ts', options: { scale: 0 } },
      { project: 'p', sheet: 'a.ts', options: { maxPage: 10 } },
      { project: 'p', sheet: 'a.ts', options: { surprise: true } },
      { project: 'p', sheet: 'a.ts', options: { format: 'gif' } },
      { project: 'p', sheet: 'a.ts' },
    ]) assert.ok(!validate(bad, renderRequestSchema).ok, `refused: ${JSON.stringify(bad)}`);
    assert.ok(!validate({ project: 'p', sheets: [], layout: 'grid' }, renderGroupRequestSchema).ok, 'a group needs at least one sheet');
    assert.ok(!validate({ project: 'p', sheets: ['a.ts'], layout: 'sideways' }, renderGroupRequestSchema).ok, 'a group layout is grid or compact');
  }
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
  // The group sheet of Test 6 is not one of the fixtures' sheets: it must not be left where a later hash of assets/ would see it.
  for (const leftover of ['props/props-grid.png', 'props/props-grid.json']) rmSync(resolve(ref.dir, 'assets', leftover), { force: true });
}

console.log('✅ renderSheet checks passed');
