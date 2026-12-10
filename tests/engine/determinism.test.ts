import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { createRng } from '@diorama/core/random';
import { lintSource } from '../../apps/cli/lint.js';

console.log('🧪 Checking that the engine is deterministic ...\n');

// ---------------------------------------------------------------------------------------------
// 1. createRng needs a seed: there is no automatic one, because a clock seed draws other pixels
//    on every export.
// ---------------------------------------------------------------------------------------------

assert.throws(
  () => createRng(undefined as unknown as number),
  (error: unknown) => error instanceof Error && error.message.includes('pieceRng(ctx)') && error.message.includes('effectRng(ctx, salt)'),
  'a seedless createRng throws, and names pieceRng(ctx) and effectRng(ctx, salt)',
);
assert.throws(() => createRng(null as unknown as number), /seed is required/, 'a null seed is no seed either');

for (const seed of [7, 'crate', 0, '']) {
  const a = createRng(seed);
  const b = createRng(seed);
  assert.deepEqual([a.random(), a.random(), a.random()], [b.random(), b.random(), b.random()], `the seed ${JSON.stringify(seed)} draws the same values twice`);
}

// ---------------------------------------------------------------------------------------------
// 2. The lint the scan relies on can fail.
// ---------------------------------------------------------------------------------------------

assert.equal(lintSource('x.ts', 'const r = Math.random();', { colors: false })[0]?.rule, 'random', 'Math.random is reported');
assert.equal(lintSource('x.ts', 'const t = Date.now();', { colors: false })[0]?.rule, 'clock', 'Date.now is reported');
assert.equal(lintSource('x.ts', 'const r = createRng();', { colors: false })[0]?.rule, 'random', 'an unseeded createRng is reported');
assert.equal(lintSource('x.ts', "const c = '#ff0000';", { colors: false }).length, 0, 'colors are not checked in the engine scan');
assert.equal(lintSource('x.ts', "const c = '#ff0000';").length, 1, 'colors are still checked by default');

// ---------------------------------------------------------------------------------------------
// 3. No engine file reads the clock or Math.random, or calls createRng without a seed.
// ---------------------------------------------------------------------------------------------

const ROOT = resolve('.').split(sep).join('/');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'temp', 'scratch', '.tanstack', '.diorama-trash', '.docs-snippets']);

function scanFiles(dir: string, exts = ['.ts', '.tsx']): string[] {
  const results: string[] = [];
  try {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        if (SKIP_DIRS.has(entry)) continue;
        results.push(...scanFiles(full, exts));
      } else if (exts.some(ext => full.endsWith(ext)) && !full.endsWith('.d.ts')) {
        results.push(full);
      }
    }
  } catch {
    // The directory may not exist.
  }
  return results;
}

const ENGINE_FOLDERS = ['packages/core/src', 'packages/draw/src', 'packages/volume/src', 'packages/rig/src', 'packages/runtime/src', 'packages/phaser/src'];
const engineFiles = ENGINE_FOLDERS.flatMap(folder => scanFiles(folder));
assert.ok(engineFiles.length > 50, 'the scan finds the engine and both packages');

const problems: string[] = [];
for (const file of engineFiles) {
  const path = file.split(sep).join('/').replace(`${ROOT}/`, '');
  for (const issue of lintSource(path, readFileSync(file, 'utf8'), { colors: false })) {
    if (issue.rule === 'random' || issue.rule === 'clock') problems.push(`${issue.path}:${issue.line} (${issue.rule})`);
  }
}
assert.equal(problems.length, 0, `The engine reads the clock or Math.random, or calls createRng() without a seed:\n${problems.map(p => `  - ${p}`).join('\n')}`);

console.log('✅ determinism checks passed\n');
