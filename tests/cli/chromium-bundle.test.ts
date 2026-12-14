/**
 * REND-03 (D-28): the Chromium backend starts no Vite. A sheet and its imports are bundled in memory with esbuild and handed to
 * the page by request routing (apps/cli/render/bundle.ts, apps/cli/render/backends/chromium.ts). These tests hold the three
 * things that change: the export runs with `vite` unimportable, an edited source is a new bundle (a stale bundle would show a
 * wrong image with no warning), and a group sheet (`--grid`) is served by the same routing. The pixels do not change: the image
 * gate and `npm run compare-exports` prove that, and Test 1 checks the sheet against the committed manifest where the manifest
 * was made.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hashSheet } from '../../apps/cli/sheet-hash.js';
import { createBundler } from '../../apps/cli/render/bundle.js';
import { badgeSource, writeAsset } from './helpers.js';

console.log('🧪 Checking the Chromium backend without Vite ...\n');

const ROOT = resolve('.');
const FIXTURES = 'tests/fixtures/primitives';
const created: string[] = [];
let copies = 0;

/** A copy of the fixtures project under projects/ (without its exports or cache), removed when the test ends. */
function copyFixtures(): { name: string; dir: string; rel: string } {
  const name = `zz-bundle-${process.pid}-${copies++}`;
  const dir = resolve('projects', name);
  created.push(dir);
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve(FIXTURES), dir, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) });
  return { name, dir, rel: `projects/${name}` };
}

/** A module hook that refuses to resolve `vite`, so any import of it on the export's path ends the run. */
const hooks = mkdtempSync(join(tmpdir(), 'diorama-no-vite-'));
created.push(hooks);
writeFileSync(join(hooks, 'refuse.mjs'), `export async function resolve(specifier, context, next) {
  if (specifier === 'vite' || specifier.startsWith('vite/')) throw new Error('vite was imported on the export path');
  return next(specifier, context);
}
`);
writeFileSync(join(hooks, 'register.mjs'), `import { register } from 'node:module';
register(${JSON.stringify(pathToFileURL(join(hooks, 'refuse.mjs')).href)});
`);

/** Runs the exporter with `vite` unimportable. Never throws: callers check the status. */
function exportWithoutVite(args: string[]): { status: number | null; output: string } {
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(join(hooks, 'register.mjs')).href, 'apps/cli/export.ts', ...args], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, maxBuffer: 64 * 1024 * 1024,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

try {
  // Test 1: the export of a sheet runs with `vite` unimportable, and the sheet is the one the manifest holds.
  {
    const project = copyFixtures();
    const run = exportWithoutVite([project.name, 'props/cube', '--no-cache']);
    assert.equal(run.status, 0, `the export fails without Vite:\n${run.output}`);
    assert.ok(!/vite was imported/.test(run.output), 'something imported vite on the export path');
    const png = resolve(project.dir, 'assets/props/cube.png');
    assert.ok(existsSync(png), 'the sheet was not written');
    const manifest = JSON.parse(readFileSync(resolve('tests/gate/exports-manifest.json'), 'utf8')) as { platform: string; sets: Record<string, { sheets: Record<string, { pixels: string; size: string }> }> };
    const recorded = manifest.sets.synthetic.sheets['props/cube'];
    const made = hashSheet(png);
    assert.equal(made.size, recorded.size, 'the sheet is not the size the manifest holds');
    if (manifest.platform === `${process.platform}-${process.arch}`) {
      assert.equal(made.pixels, recorded.pixels, 'the pixels of props/cube differ from the manifest (the bundler changed an image)');
    } else {
      console.log(`  (the pixel hash of props/cube is checked on ${manifest.platform} only: Chromium draws a little differently on each platform)`);
    }
    console.log('  ✓ the export runs with vite unimportable and writes the sheet the manifest holds');
  }

  // Test 2: an edited source re-bundles; a file the sheet does not reach changes nothing; the export shows the edit.
  {
    const project = copyFixtures();
    writeAsset(project.dir, 'badge-sheet', badgeSource.replace("fill: preview ? '#00ff00' : '#ff0000'", 'fill: BADGE'));
    // The asset takes its colour from another file of the project: the edit is to an import, not to the sheet.
    writeFileSync(resolve(project.dir, 'src/badge-color.ts'), "export const BADGE = '#ff0000';\n");
    const source = resolve(project.dir, 'src/badge-sheet.ts');
    writeFileSync(source, `import { BADGE } from './badge-color';\n${readFileSync(source, 'utf8')}`);
    writeFileSync(resolve(project.dir, 'src/unrelated.ts'), 'export const UNRELATED = 1;\n');

    const sheet = `${project.rel}/sheets/badge-sheet.ts`;
    const bundler = createBundler(ROOT);
    const first = await bundler.bundleSheet(project.rel, sheet);
    const again = await bundler.bundleSheet(project.rel, sheet);
    assert.equal(again.key, first.key, 'the same sources must give the same key');
    assert.equal(again.code, first.code, 'the same sources must give the same bundle');
    assert.ok(first.code.includes('#ff0000'), 'the imported colour is in the bundle');

    writeFileSync(resolve(project.dir, 'src/unrelated.ts'), 'export const UNRELATED = 2;\n');
    assert.equal((await bundler.bundleSheet(project.rel, sheet)).key, first.key, 'a file the sheet does not reach changed its key');

    writeFileSync(resolve(project.dir, 'src/badge-color.ts'), "export const BADGE = '#0000ff';\n");
    const edited = await bundler.bundleSheet(project.rel, sheet);
    assert.notEqual(edited.key, first.key, 'an edit to an imported file kept the key');
    assert.ok(edited.code.includes('#0000ff') && !edited.code.includes('#ff0000'), 'the edit is not in the new bundle');

    // The same through the export: two runs, one edit between them, two different images.
    writeFileSync(resolve(project.dir, 'src/badge-color.ts'), "export const BADGE = '#ff0000';\n");
    assert.equal(exportWithoutVite([project.name, 'badge-sheet', '--no-cache']).status, 0, 'the first export failed');
    const before = readFileSync(resolve(project.dir, 'assets/badge-sheet.png'));
    writeFileSync(resolve(project.dir, 'src/badge-color.ts'), "export const BADGE = '#0000ff';\n");
    assert.equal(exportWithoutVite([project.name, 'badge-sheet', '--no-cache']).status, 0, 'the second export failed');
    const after = readFileSync(resolve(project.dir, 'assets/badge-sheet.png'));
    assert.ok(!before.equals(after), 'the export of an edited import is the old image');
    console.log('  ✓ an edit to an imported file is a new bundle and a new image; an unrelated file is not');
  }

  // Test 3: a group export (--grid) goes through the routed sheet-runner page.
  {
    const project = copyFixtures();
    const run = exportWithoutVite([project.name, 'props', '--grid', '--no-cache']);
    assert.equal(run.status, 0, `the group export fails without Vite:\n${run.output}`);
    assert.ok(existsSync(resolve(project.dir, 'assets/props/props-grid.png')), `the grid sheet was not written:\n${run.output}`);
    console.log('  ✓ --grid renders through the routed sheet-runner page');
  }

  // A source that does not build says why, with the file and line, and the others go on.
  {
    const project = copyFixtures();
    writeFileSync(resolve(project.dir, 'sheets/props/broken.ts'), "import { nothing } from '../../src/not-there';\nexport default nothing;\n");
    const run = exportWithoutVite([project.name, '--no-cache']);
    assert.notEqual(run.status, 0, 'a sheet that does not build must fail the run');
    assert.ok(/props\/broken/.test(run.output) && /not-there/.test(run.output), `the failure does not name the sheet and the file:\n${run.output}`);
    assert.ok(existsSync(resolve(project.dir, 'assets/props/cube.png')), 'one broken sheet stopped the others');
    console.log('  ✓ a sheet that does not build fails alone, naming the file');
  }
} finally {
  for (const path of created) rmSync(path, { recursive: true, force: true });
}

console.log('\n✨ Chromium without Vite tests passed.\n');
