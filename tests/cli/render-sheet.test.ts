/**
 * REND-01: every sheet the exporter writes comes from one entry point, `renderSheet(session, request)`
 * (apps/cli/render/render-sheet.ts): the backend renders and returns bytes, `buildAtlas` assembles the atlas, the
 * post-process trims, and `writeRenderedSheet` writes. Chromium is the first backend. This test holds the refactor to
 * "no image changes": the bytes `renderSheet` returns are the bytes the export writes, and the atlas is the same.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { findProject } from '../../apps/cli/project.js';
import { chromiumBackend } from '../../apps/cli/render/backends/chromium.js';
import { renderSheet } from '../../apps/cli/render/render-sheet.js';
import { hashPixels } from '../../apps/cli/sheet-hash.js';

console.log('🧪 Checking renderSheet ...\n');

const ROOT = resolve('.');
const SPEC = 'tests/fixtures/primitives';
const ref = findProject(SPEC, ROOT);
assert.ok(ref, `findProject("${SPEC}") must resolve the fixtures project`);

/** Runs the real export command on the fixtures; the files it writes are what renderSheet is compared with. */
function npmExport(args: string[]): { status: number | null; output: string } {
  const run = spawnSync('npm', ['run', '--silent', 'export', '--', SPEC, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32' });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

// Test 1: the bytes renderSheet returns for props/cube hash like the PNG the export writes, and the atlas is the same.
{
  const exported = npmExport([]);
  assert.equal(exported.status, 0, `the export must exit 0:\n${exported.output}`);

  const backend = chromiumBackend({ rootDir: ROOT });
  try {
    const session = await backend.open({ dir: ref.rel, name: ref.name });
    try {
      const rendered = await renderSheet(session, { project: ref.name, sheet: 'props/cube.ts', options: {} });
      const written = readFileSync(resolve(ref.dir, 'assets/props/cube.png'));
      assert.equal(rendered.pages.length, 1, 'an untrimmed sheet is one page');
      assert.deepEqual(hashPixels(Buffer.from(rendered.pages[0])), hashPixels(written), 'the returned pixels are the written pixels');
      assert.ok(Buffer.from(rendered.pages[0]).equals(written), 'the returned bytes are the written bytes');
      const atlas = JSON.parse(readFileSync(resolve(ref.dir, 'assets/props/cube.json'), 'utf8'));
      assert.deepEqual(JSON.parse(JSON.stringify(rendered.atlas)), atlas, 'the returned atlas is the written atlas');
      assert.deepEqual(rendered.reads, {}, 'reads stay empty until the style lock');
    } finally {
      await session.close();
    }
  } finally {
    await backend.close();
  }
}

console.log('✅ renderSheet checks passed');
