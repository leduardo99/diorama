/**
 * The exporter checks what a sheet declares for the game and every atlas it writes against the strict schema
 * (`@diorama/schema`): a field the sheet's role does not have is an error that names its path and writes nothing, and data
 * with no role of the engine's is the game's own and is written as it is.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateAtlas } from '@diorama/schema';

console.log('🧪 Checking that the export refuses an atlas the strict schema rejects...\n');

const name = `zz-atlas-schema-${Date.now()}`;
const dir = resolve('projects', name);
const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', ...args], { encoding: 'utf8' });
const sheet = resolve(dir, 'src/props/crate.ts');

try {
  assert.equal(run('apps/cli/cli.ts', 'new-project', name).status, 0);
  assert.equal(run('apps/cli/cli.ts', 'new-asset', name, 'props/crate').status, 0);
  const source = readFileSync(sheet, 'utf8');
  assert.ok(source.includes("data: { role: 'prop' }"), 'a new asset declares its role');
  const withData = (data: string) => writeFileSync(sheet, source.replace("data: { role: 'prop' }", `data: ${data}`), 'utf8');

  // A field the role does not have: refused with its path, and nothing is written.
  withData("{ role: 'prop', hp: 5, states: 3 }");
  const refused = run('apps/cli/export.ts', name);
  const said = refused.stdout + refused.stderr;
  assert.notEqual(refused.status, 0, `an unknown field fails the export: ${said}`);
  assert.ok(said.includes('meta.data.hp: unknown key "hp"') && said.includes('[schema.unknown-key]'), said);
  assert.ok(said.includes('meta.data.states: expected an array, got a number [schema.wrong-type]'), said);
  assert.ok(!existsSync(resolve(dir, 'assets/props/crate.png')), 'a bad declaration leaves no output behind');

  // Data with no role of the engine's is the game's own.
  withData("{ role: 'crate-kind', hp: 5 }");
  const custom = run('apps/cli/export.ts', name);
  assert.equal(custom.status, 0, custom.stdout + custom.stderr);
  assert.equal(JSON.parse(readFileSync(resolve(dir, 'assets/props/crate.json'), 'utf8')).meta.data.hp, 5, 'the game\'s own data is written as it is');

  // The engine's role with its own fields exports, and what was written is what the schema accepts.
  withData("{ role: 'prop', label: 'Crate', group: 'prop' }");
  const fine = run('apps/cli/export.ts', name);
  assert.equal(fine.status, 0, fine.stdout + fine.stderr);

  // Contract 2 (D-38): a painted atlas gains only the hash of what it read of the project's style lock.
  const painted = JSON.parse(readFileSync(resolve(dir, 'assets/props/crate.json'), 'utf8')).meta;
  assert.match(painted.lockHash, /^[0-9a-f]{64}$/, 'a project with a style lock writes lockHash');
  for (const absent of ['filter', 'displayScale', 'padding']) assert.ok(!(absent in painted), `a painted atlas has no ${absent}`);
  const again = run('apps/cli/export.ts', name, '--no-cache');
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(JSON.parse(readFileSync(resolve(dir, 'assets/props/crate.json'), 'utf8')).meta.lockHash, painted.lockHash, 'the hash is the same with or without the cache');

  // A pixel-shaped atlas carries all four, and the strict schema takes them.
  const pixelShaped = { meta: { ...painted, filter: 'nearest', displayScale: 3, padding: 1 }, frames: {} };
  assert.ok(validateAtlas(pixelShaped).ok, 'lockHash, filter, displayScale and padding are accepted together');
  assert.ok(!validateAtlas({ ...pixelShaped, meta: { ...pixelShaped.meta, displayScale: 2.5 } }).ok, 'a fractional display scale is refused');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('✅ atlas schema export checks passed');
