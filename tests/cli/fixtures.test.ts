/**
 * The synthetic fixtures project (tests/fixtures/primitives): the small project CI exports on every pull request, so
 * the image gate sees every engine path at low cost. This test exports it through the real commands, by path, checks
 * that every sheet wrote its PNG and atlas, and runs the strict check (layout rules and the determinism lint).
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { findProject } from '../../apps/cli/project.js';

console.log('🧪 Checking the synthetic fixtures ...\n');

const ROOT = resolve('.');
const SPEC = 'tests/fixtures/primitives';

const ref = findProject(SPEC, ROOT);
assert.ok(ref, `findProject("${SPEC}") must resolve the fixtures project`);
assert.equal(ref.rel, SPEC);
assert.equal(ref.root, 'tests/fixtures');
assert.equal(findProject('primitives', ROOT)?.rel, SPEC, 'a bare name finds the fixtures project too');

function npm(args: string[]) {
  const run = spawnSync('npm', ['run', ...args], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

const exported = npm(['export', '--', SPEC]);
assert.equal(exported.status, 0, `the export must exit 0:\n${exported.output}`);

const SHEETS = ['props/cube', 'props/sphere', 'props/ramp', 'sprites/outlined', 'tiles/floor', 'characters/figure/idle', 'characters/motion-figure/walk'];
for (const sheet of SHEETS) {
  for (const ext of ['png', 'json']) {
    const file = resolve(ref.dir, 'assets', `${sheet}.${ext}`);
    assert.ok(existsSync(file), `the export must write ${SPEC}/assets/${sheet}.${ext}`);
  }
}

// The rigged figure is the most fragile path: its atlas must hold frames for 8 distinct facings.
const atlas = JSON.parse(readFileSync(resolve(ref.dir, 'assets', 'characters/figure/idle.json'), 'utf8')) as { meta: { directions: string[] }; frames: Record<string, unknown> };
const facings = new Set(Object.keys(atlas.frames).map(key => key.split('_')[0]));
assert.equal(facings.size, 8, `the figure's frames must cover 8 distinct facings, got ${[...facings].join(', ')}`);
assert.deepEqual([...facings].sort(), [...atlas.meta.directions].sort(), 'the frames and meta.directions name the same facings');

const checked = npm(['check', '--', SPEC, '--strict']);
assert.equal(checked.status, 0, `the strict check must exit 0:\n${checked.output}`);

console.log('✅ fixtures checks passed');
