/**
 * The registry of art directions (ARCH-04, D-44): a project's style lock picks its direction, the direction picks the backend, and
 * nothing outside the registry asks "is this pixel art?". The suite reads the registry itself, so a direction added later is held to
 * the same rules with no change here.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { backendFor, directionOf, directionOfLock, directions } from '../../apps/cli/directions.js';

console.log('🧪 Checking the art direction registry ...\n');

// Test 4: the lock's direction is the project's; no lock is volume; a direction outside the registry lists the ones inside it.
{
  assert.equal(directionOf({ dir: 'tests/fixtures/pixel' }).id, 'pixel', 'the pixel fixture is a pixel project');
  assert.equal(directionOf({ dir: 'tests/fixtures/pixel' }).backend, 'pixel', 'drawn by the pixel backend');
  assert.equal(directionOf({ dir: 'tests/fixtures/primitives' }).id, 'volume', 'the primitives fixture is a volume project');
  assert.equal(directionOf({ dir: 'tests/fixtures/primitives' }).backend, 'chromium', 'drawn in Chromium');
  assert.equal(directionOf({ dir: 'tests/fixtures/does-not-exist' }).id, 'volume', 'a folder with no lock is volume, as every project was before the lock');
  assert.equal(directionOfLock('{ not json').id, 'volume', 'a lock that is not JSON is left to `check`, and draws as it did');
  assert.equal(directionOfLock('{"direction":"painted"}').id, 'painted');
  assert.throws(() => directionOfLock('{"direction":"isometric"}'), (err: Error) => /pixel/.test(err.message) && /painted/.test(err.message) && /volume/.test(err.message) && /isometric/.test(err.message), 'an unknown direction fails with the list of known ones');
  assert.throws(() => directionOfLock('{"direction":"toString"}'), /not one of the known art directions/, 'a name inherited from Object is not a direction');
}

// Every registered direction names itself, its backend, and a backend the registry can make; the pixel one starts no browser.
{
  for (const [id, direction] of Object.entries(directions)) {
    assert.equal(direction.id, id, `${id} is registered under its own id`);
    assert.ok(['pixel', 'chromium'].includes(direction.backend), `${id} names a backend`);
    const backend = backendFor(direction, { rootDir: process.cwd() });
    assert.equal(backend.id, direction.backend, `${id} draws with the backend it names`);
    assert.equal(typeof backend.version, 'function');
    await backend.close();
  }
  assert.deepEqual([...directions.pixel.presets].sort(), ['pixel-16', 'pixel-32', 'pixel-48'], 'the pixel direction offers the three size presets');
  assert.equal(directions.pixel.trim, false, 'pixel sheets are not trimmed');
  assert.equal(directions.volume.trim, true);
}

// No code outside the registry tests a lock's direction for 'pixel' (the options of `new-project`, a flag of the command line, are not a lock).
// The lock schema is the one other place: "a pixel lock has its pixel block" is a rule of the lock's own format, not a choice of backend.
{
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  for (const root of ['apps', 'packages', 'scripts']) walk(root);
  const found = files
    .filter((file) => !file.endsWith(join('apps', 'cli', 'directions.ts')) && !file.endsWith(join('packages', 'schema', 'src', 'style-lock.ts')))
    .filter((file) => /\.direction\s*[!=]==?\s*['"]pixel['"]|\.backend\s*[!=]==?\s*['"]pixel['"]/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(found, [], `these files test for the pixel direction outside apps/cli/directions.ts:\n${found.join('\n')}`);
}

console.log('✅ art direction registry checks passed\n');
