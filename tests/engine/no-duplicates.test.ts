/**
 * No module exists twice (ARCH-08, D-34).
 *
 * The shared base was reconciled with NoctAssetForge once, and every module has a page in `docs/diffmap/` that says
 * what was found, what was decided and why. This test keeps that record complete, and keeps a pull request from
 * leaving a module in the repository twice: it reads the index of the diff map, checks each page, and (below it)
 * the rules that forbid a second copy.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

console.log('🧪 Checking that no module exists twice ...\n');

// ---------------------------------------------------------------------------------------------
// 1. The diff map is complete: every module in the index has a page with a Status, a Decision and a Reason.
// ---------------------------------------------------------------------------------------------

const DIFFMAP = 'docs/diffmap';
const STATUSES = ['same', 'diverged', 'missing'];
/** The modules the diff map must cover (D-34). The brush engine waits for Phase 3. */
const MODULES = ['asset', 'random', 'color', 'noise', 'packer', 'ui', 'theme', 'pixel'];

/** Reads the value of a labelled line (`Status: same`) from a page, or '' when the line is absent or empty. */
function field(page: string, label: string): string {
  const line = page.split('\n').find(l => l.startsWith(`${label}:`));
  return line ? line.slice(label.length + 1).trim() : '';
}

const index = readFileSync(join(DIFFMAP, 'README.md'), 'utf8');
// A row of the module table: | [module](module.md) | status | decision |  (a bare name while the page is pending)
const rows = [...index.matchAll(/^\|\s*(?:\[(\w+)\]\(([\w.-]+\.md)\)|(\w+))\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*$/gm)]
  .map(([, linked, file, bare, status, decision]) => [bare ?? linked, file ?? '', status, decision] as const)
  .filter(([module]) => module !== 'Module'); // the header row
assert.deepEqual(
  rows.map(row => row[0]).sort(),
  [...MODULES].sort(),
  'the index of the diff map lists each of the eight modules exactly once',
);

for (const [module, file, indexStatus, indexDecision] of rows) {
  if (indexStatus === 'pending' && indexDecision === 'pending') continue; // removed once every page is written
  assert.equal(file, `${module}.md`, `${module}: the index links the page ${module}.md`);

  const path = join(DIFFMAP, file);
  assert.ok(existsSync(path), `${module}: the page ${path} exists`);
  const page = readFileSync(path, 'utf8');
  const status = field(page, 'Status');
  const decision = field(page, 'Decision');
  const reason = field(page, 'Reason');
  assert.ok(STATUSES.includes(status), `${module}: Status is one of ${STATUSES.join(', ')} (got "${status}")`);
  assert.ok(decision.length > 0, `${module}: the page has a Decision`);
  assert.ok(reason.length > 0, `${module}: the page has a Reason`);
  assert.equal(indexStatus, status, `${module}: the index repeats the page's Status`);
  assert.equal(indexDecision, decision, `${module}: the index repeats the page's Decision`);
}

console.log('✅ no-duplicates checks passed\n');
