/**
 * The synthetic fixtures project (tests/fixtures/primitives): the small project CI exports on every pull request, so
 * the image gate sees every engine path at low cost. This test exports it through the real commands, by path, checks
 * that every sheet wrote its PNG and atlas, and runs the strict check (layout rules and the determinism lint).
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { findProject } from '../../tools/project.js';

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

const SHEETS = ['props/cube'];
for (const sheet of SHEETS) {
  for (const ext of ['png', 'json']) {
    const file = resolve(ref.dir, 'assets', `${sheet}.${ext}`);
    assert.ok(existsSync(file), `the export must write ${SPEC}/assets/${sheet}.${ext}`);
  }
}

const checked = npm(['check', '--', SPEC, '--strict']);
assert.equal(checked.status, 0, `the strict check must exit 0:\n${checked.output}`);

console.log('✅ fixtures checks passed');
