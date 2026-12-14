/**
 * No module exists twice (ARCH-08, D-34).
 *
 * The shared base was reconciled with NoctAssetForge once, and every module has a page in `docs/diffmap/` that says
 * what was found, what was decided and why. This test keeps that record complete, and keeps a pull request from
 * leaving a module in the repository twice: it reads the index of the diff map, checks each page, and (below it)
 * the rules that forbid a second copy.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

console.log('🧪 Checking that no module exists twice ...\n');

// ---------------------------------------------------------------------------------------------
// 1. The diff map is complete: every module in the index has a page with a Status, a Decision and a Reason.
// ---------------------------------------------------------------------------------------------

const DIFFMAP = 'docs/diffmap';
const STATUSES = ['same', 'diverged', 'missing'];
const DECISIONS = ['keep Diorama', 'take Noct', 'merge', 'rewrite', 'superseded'];
/** The modules the diff map must cover (D-34), and the four pages of the brush merge (PNT-01, D-42). */
const MODULES = ['asset', 'random', 'color', 'noise', 'packer', 'ui', 'theme', 'pixel', 'brush-registry', 'brush-renderers', 'brush-core', 'brush-ops'];

/** Reads the value of a labelled line (`Status: same`) from a page, or '' when the line is absent or empty. */
function field(page: string, label: string): string {
  const line = page.split('\n').find(l => l.startsWith(`${label}:`));
  return line ? line.slice(label.length + 1).trim() : '';
}

const index = readFileSync(join(DIFFMAP, 'README.md'), 'utf8');
// A row of the module table: | [module](module.md) | status | decision |
const rows = [...index.matchAll(/^\|\s*\[([\w-]+)\]\(([\w.-]+\.md)\)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*$/gm)].map(
  ([, module, file, status, decision]) => [module, file, status, decision] as const,
);
assert.deepEqual(
  rows.map(row => row[0]).sort(),
  [...MODULES].sort(),
  'the index of the diff map lists each of the modules and brush pages exactly once',
);

for (const [module, file, indexStatus, indexDecision] of rows) {
  assert.equal(file, `${module}.md`, `${module}: the index links the page ${module}.md`);

  const path = join(DIFFMAP, file);
  assert.ok(existsSync(path), `${module}: the page ${path} exists`);
  const page = readFileSync(path, 'utf8');
  const status = field(page, 'Status');
  const decision = field(page, 'Decision');
  const reason = field(page, 'Reason');
  assert.ok(STATUSES.includes(status), `${module}: Status is one of ${STATUSES.join(', ')} (got "${status}")`);
  assert.ok(DECISIONS.includes(decision), `${module}: Decision is one of ${DECISIONS.join(', ')} (got "${decision}")`);
  assert.ok(reason.length > 0, `${module}: the page has a Reason`);
  assert.equal(indexStatus, status, `${module}: the index repeats the page's Status`);
  assert.equal(indexDecision, decision, `${module}: the index repeats the page's Decision`);
}

// ---------------------------------------------------------------------------------------------
// 2. The rules that forbid a second copy. They look at named symbols and literals, not at clones in general: a copy
//    under a new name passes until a page of the diff map names it.
// ---------------------------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', 'dist', '.vite', '.tanstack', '.git']);
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.html'];

/** Every source file under the given folders, skipping installed packages and build output. */
function sourceFiles(...roots: string[]): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path);
      } else if (SOURCE_EXTENSIONS.some(ext => entry.name.endsWith(ext))) {
        files.push(path);
      }
    }
  };
  for (const root of roots) walk(root);
  return files;
}

/** The files (as path, count) of `files` in which the pattern matches, for a failure message. */
function matches(files: string[], pattern: RegExp): string[] {
  const found: string[] = [];
  for (const file of files) {
    const count = readFileSync(file, 'utf8').match(pattern)?.length ?? 0;
    for (let i = 0; i < count; i++) found.push(file);
  }
  return found;
}

const engineAndApps = sourceFiles('packages', 'apps');

// The ordered-dither matrix is defined once: the integer matrix in core, which the runner pages import.
const ditherCopies = matches(engineAndApps, /\[\s*0,\s*8,\s*2,\s*10\s*\]/g);
assert.equal(ditherCopies.length, 1, `the Bayer matrix is defined once, in packages/core/src/noise.ts; found:\n${ditherCopies.map(f => `  - ${f}`).join('\n')}`);
assert.equal(ditherCopies[0], join('packages', 'core', 'src', 'noise.ts'), 'the one Bayer matrix is the one in core');

// Exactly one RenderBackend interface: the render pipeline's (the spike's benchmark harness calls its own SpikeBackend).
const backends = matches(sourceFiles('packages', 'apps', 'scripts'), /\binterface RenderBackend\b/g);
assert.equal(backends.length, 1, `exactly one interface RenderBackend exists; found:\n${backends.map(f => `  - ${f}`).join('\n')}`);
assert.equal(backends[0], join('apps', 'cli', 'render', 'backend.ts'), 'the one RenderBackend is the render pipeline\'s');

// The brush registry is the one place a stroke's renderer is resolved: the old dispatch is gone, and the renderers
// the diff map leaves out (D-42) have not been copied over.
const registries = matches(sourceFiles('packages', 'apps'), /\bclass BrushRegistry\b/g);
assert.deepEqual(registries, [join('packages', 'draw', 'src', 'internal', 'brush-registry.ts')], 'exactly one brush registry exists');
assert.ok(!existsSync(join('packages', 'draw', 'src', 'internal', 'renderers', 'index.ts')), 'the renderStroke dispatch module is deleted');
const dispatches = matches(engineAndApps, /\brenderStroke\b/g);
assert.equal(dispatches.length, 0, `renderStroke was superseded by the brush registry:\n${dispatches.map(f => `  - ${f}`).join('\n')}`);
const leftOut = matches(engineAndApps, /\b(?:renderSketchStroke|renderDoubleStroke|renderStampStroke)\b/g);
assert.equal(leftOut.length, 0, `a brush renderer that the diff map leaves out appeared:\n${leftOut.map(f => `  - ${f}`).join('\n')}`);

// The shape helpers are ported once, and the parts of the brush set that D-42 leaves out stay out: the modeling and
// primitive ops, `params.ts`, the screen-space textures and the stamps (see docs/diffmap/brush-ops.md).
const groups = matches(sourceFiles('packages', 'apps'), /\bclass Group\b/g);
assert.deepEqual(groups, [join('packages', 'draw', 'src', 'shapes', 'group.ts')], 'exactly one Group class exists');
const mirrors = matches(sourceFiles('packages', 'apps'), /\bexport function mirror\b/g);
assert.deepEqual([...new Set(mirrors)], [join('packages', 'draw', 'src', 'ops', 'symmetry.ts')], 'exactly one mirror exists');
const patternTables = matches(sourceFiles('packages', 'apps'), /\bexport function cellHash\b/g);
assert.deepEqual(patternTables, [join('packages', 'volume', 'src', 'patterns.ts')], 'the surface patterns are defined once, in @diorama/volume');
for (const left of ['stamps', 'params.ts', join('ops', 'model.ts'), join('ops', 'primitive.ts'), join('textures', 'custom.ts'), join('textures', 'stamp-scatter.ts')]) {
  assert.ok(!existsSync(join('packages', 'draw', 'src', left)), `packages/draw/src/${left} stays out (D-42)`);
}
const leftOutApis = matches(engineAndApps, /\b(?:StampScatter|StampAsset|definePrimitive|defineModel)\b/g);
assert.equal(leftOutApis.length, 0, `an API that the diff map leaves out appeared:\n${leftOutApis.map(f => `  - ${f}`).join('\n')}`);

// Symbols that exist only in NoctAssetForge have not been copied over (the diff map says what replaces them).
const noctOnly = matches(engineAndApps, /\b(?:PixelCanvas|defineTheme)\b/g);
assert.equal(noctOnly.length, 0, `a NoctAssetForge-only symbol appeared (PixelCanvas, defineTheme):\n${noctOnly.map(f => `  - ${f}`).join('\n')}`);

// No folder named legacy or compat: a duplicate is deleted in the pull request that adds its replacement.
const shimFolders: string[] = [];
const findShims = (dir: string): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.name === 'legacy' || entry.name === 'compat') shimFolders.push(path);
    findShims(path);
  }
};
findShims('packages');
findShims('apps');
assert.equal(shimFolders.length, 0, `no folder named legacy or compat exists:\n${shimFolders.map(f => `  - ${f}`).join('\n')}`);

console.log('✅ no-duplicates checks passed\n');
