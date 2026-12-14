/**
 * The style lock's version 2 (LOCK-01, D-27): the two palette fields only the removed pixel direction used are gone, a version 1 lock
 * keeps reading by conversion in memory, `style-lock migrate` rewrites it as version 2 and a second run changes nothing. The proof is
 * on a copy of the fixtures project under projects/: its lock is made version 1 again, it exports as it is, then migrate upgrades it,
 * and it exports to the same pixels (only the atlas's lockHash follows the lock's text). The copy is removed when the test ends.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStyleLock } from '@diorama/schema';
import { cli } from './helpers.js';

console.log('🧪 Checking the style lock migration to version 2 ...\n');

const FIXTURES = 'tests/fixtures/primitives';
const name = `zz-migrate-${process.pid}`;
const dir = resolve('projects', name);
const lockPath = resolve(dir, 'style.lock.json');

/** The committed version 2 lock as a version 1 file: version 1, and the two palette fields version 2 dropped, as the old command wrote them. */
function asVersion1(text: string): string {
  const lock = JSON.parse(text);
  const { tokens, ramps } = lock.palette;
  return `${JSON.stringify({ ...lock, version: 1, palette: { source: { name: 'Old palette', author: 'Nobody', url: 'https://example.com/palette', licence: 'CC0-1.0', accessed: '2026-12-11' }, tokens, ramps, highlights: [] } }, null, 2)}\n`;
}

/** Runs the real export of one sheet; returns the atlas and the image it wrote. */
function exportCube(): { atlas: { meta: { lockHash: string } }; image: Buffer } {
  const run = spawnSync('npm', ['run', '--silent', 'export', '--', `projects/${name}`, 'props/cube', '--no-cache'], { cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, `the export must exit 0:\n${run.stdout}${run.stderr}`);
  const out = resolve(dir, 'assets', 'props');
  return { atlas: JSON.parse(readFileSync(resolve(out, 'cube.json'), 'utf8')), image: readFileSync(resolve(out, 'cube.png')) };
}

try {
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve(FIXTURES), dir, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) });
  const committed = readFileSync(lockPath, 'utf8');
  const v1Text = asVersion1(committed);
  writeFileSync(lockPath, v1Text);

  // Test 1: the version 1 file reads, as the version 2 value, everywhere (check reads the lock too).
  const read = parseStyleLock(v1Text, 'style.lock.json');
  assert.ok(read.ok, 'a version 1 lock reads');
  if (read.ok) {
    assert.equal(read.value.version, 2);
    assert.deepEqual(Object.keys(read.value.palette), ['tokens', 'ramps']);
  }
  const checked = cli(['check', `projects/${name}`]);
  assert.equal(checked.code, 0, `check reads a version 1 lock:\n${checked.stdout}${checked.stderr}`);

  // Test 2: the copy exports with its version 1 lock, and the file is not touched by an export.
  const before = exportCube();
  assert.equal(readFileSync(lockPath, 'utf8'), v1Text, 'an export does not rewrite the lock');

  // Test 3: migrate writes version 2 with every other field equal, and says what it did.
  const first = cli(['style-lock', 'migrate', `projects/${name}`]);
  assert.equal(first.code, 0, `migrate must exit 0:\n${first.stdout}${first.stderr}`);
  assert.ok(first.stdout.includes('upgraded from version 1 to 2'), first.stdout);
  const migrated = readFileSync(lockPath, 'utf8');
  assert.equal(migrated, committed, 'migrate writes the committed version 2 text of the fixture');
  const was = JSON.parse(v1Text);
  const now = JSON.parse(migrated);
  assert.equal(now.version, 2);
  assert.equal(migrated.includes('highlights'), false);
  assert.equal(migrated.includes('"source"'), false);
  assert.deepEqual({ ...now, version: undefined, palette: undefined }, { ...was, version: undefined, palette: undefined }, 'direction, outline, light, camera, scale, facings and overrides are equal');
  assert.deepEqual(now.palette, { tokens: was.palette.tokens, ramps: was.palette.ramps }, 'the tokens and ramps are equal');

  // Test 4: migrate is idempotent, and says the lock is current.
  const second = cli(['style-lock', 'migrate', `projects/${name}`]);
  assert.equal(second.code, 0, second.stderr);
  assert.ok(second.stdout.includes('version 2 (current)') && second.stdout.includes('already in canonical form'), second.stdout);
  assert.equal(readFileSync(lockPath, 'utf8'), migrated, 'a second migrate leaves the file byte for byte as it was');

  // Test 5: the export after migrate has the same pixels and size; only the atlas lockHash follows the text of the lock.
  const after = exportCube();
  assert.ok(before.image.equals(after.image), 'the image is the same bytes');
  assert.notEqual(after.atlas.meta.lockHash, before.atlas.meta.lockHash, 'the lockHash follows the lock text');
  assert.deepEqual({ ...after.atlas, meta: { ...after.atlas.meta, lockHash: '' } }, { ...before.atlas, meta: { ...before.atlas.meta, lockHash: '' } }, 'the rest of the atlas is the same');

  // Test 6: a version Diorama does not know is refused, with the field's path and code.
  writeFileSync(lockPath, migrated.replace('"version": 2', '"version": 3'));
  const unknown = cli(['style-lock', 'show', `projects/${name}`]);
  assert.notEqual(unknown.code, 0, 'version 3 is refused');
  assert.ok(unknown.stderr.includes('version') && unknown.stderr.includes('[schema.invalid-value]'), unknown.stderr);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('✨ style lock migration checks passed.\n');
