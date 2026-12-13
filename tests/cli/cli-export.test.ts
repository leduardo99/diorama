import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { badgeSource, run, transparentPng, writeAsset } from './helpers';

console.log('🧪 Checking export (the volume scaffold, --mockup, options, the scale, animations), inspect and --help...\n');

const project = `zz-cli-export-${Date.now()}`;
const projectDir = resolve('projects', project);

try {
  // The scaffold the export reads (new-asset itself is checked in cli-new-asset.test.ts).
  assert.equal(run(`npm run --silent new-project -- ${project}`).code, 0, 'new-project must create the project');
  assert.equal(run(`npm run --silent new-asset -- ${project} props/crate --engine volume --size 64x64`).code, 0, 'new-asset must scaffold the volume prop');

  // 3c. A volume scaffold exports as a direction sheet: 8 rows, the pivot at scale 2, the role in meta.data.
  assert.equal(run(`npm run --silent export -- ${project} props/crate`).code, 0, 'the volume scaffold must export');
  const crate = JSON.parse(readFileSync(resolve(projectDir, 'assets', 'props', 'crate.json'), 'utf8'));
  assert.deepEqual(crate.meta.directions, ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE']);
  assert.deepEqual([crate.meta.width, crate.meta.height, crate.meta.pivot.x, crate.meta.pivot.y, crate.meta.data.role], [128, 1024, 64, 100, 'prop']);
  // The scaffold draws a block-out in the theme's first material, so a new sheet exports something to look at in every facing.
  const crateLook = JSON.parse(run(`npm run --silent inspect -- projects/${project}/assets/props/crate.png --json`).stdout);
  assert.ok(crateLook.opaqueBounds && crateLook.cells.empty.length === 0, `the scaffold is not an empty sheet: ${JSON.stringify(crateLook.cells)}`);

  // 4. Mockup isolation (the review render scenery-test uses): an official export is not changed by a mockup export.
  writeAsset(projectDir, 'badge', badgeSource);
  const official = run(`npm run --silent export -- ${project} badge --json`);
  assert.equal(official.code, 0, `official export failed: ${official.stderr}`);
  const officialPath = resolve(projectDir, 'assets', 'badge.png');
  const before = readFileSync(officialPath);

  const mockup = run(`npm run --silent export -- ${project} badge --mockup --json`);
  assert.equal(mockup.code, 0, `mockup export failed: ${mockup.stderr}`);
  const mockupSummary = JSON.parse(mockup.stdout);
  assert.equal(mockupSummary.mode, 'mockup');
  assert.equal(mockupSummary.outputDir, `projects/${project}/review/mockups`);
  assert.ok(existsSync(resolve(projectDir, 'review', 'mockups', 'badge.png')), 'mockup must write to review/mockups/');
  assert.ok(readFileSync(officialPath).equals(before), 'mockup export must not change assets/badge.png');

  // 5. Unknown export options, and values they cannot take, are rejected before anything is rendered.
  for (const flag of ['--preview', '--sheet', '-c', '--jobs 0', '--jobs two', '--changed --grid']) {
    assert.notEqual(run(`npm run --silent export -- ${project} badge ${flag}`).code, 0, `${flag} must be rejected`);
  }

  // 5b. A sheet is drawn at the scale it is exported at, alone and in a group sheet: its pixels are a native render, not a
  // resampled one. The sheet pins scale 2 and fills every other column one device pixel wide; exported at 3, a canvas drawn
  // at 2 and stretched to 3 blurs the stripes and leaves far fewer than half the pixels transparent.
  mkdirSync(resolve(projectDir, 'src', 'scale'), { recursive: true });
  mkdirSync(resolve(projectDir, 'sheets', 'scale'), { recursive: true });
  writeFileSync(resolve(projectDir, 'src', 'scale', 'stripes.ts'), `import { defineAsset } from '@diorama/core';

export const stripes = defineAsset({
  width: 8,
  height: 8,
  scale: 2,
  render({ ctx, width, height, scale }) {
    ctx.fillStyle = '#ff0000';
    for (let x = 0; x < width * scale; x += 2) ctx.fillRect(x / scale, 0, 1 / scale, height);
  },
});
`, 'utf8');
  writeFileSync(resolve(projectDir, 'sheets', 'scale', 'stripes.ts'), "export { stripes as default } from '../../src/scale/stripes';\n", 'utf8');
  for (const [args, png] of [['scale/stripes', 'scale/stripes.png'], ['scale/ --grid --sheet-name=stripes-grid', 'scale/stripes-grid.png']]) {
    assert.equal(run(`npm run --silent export -- ${project} ${args} --scale=3`).code, 0, `export ${args} at scale 3`);
    const shot = JSON.parse(run(`npm run --silent inspect -- projects/${project}/assets/${png} --json`).stdout);
    assert.deepEqual([shot.width, shot.transparentShare, shot.distinctOpaqueColors], [24, 0.5, 1], `${png} is drawn at scale 3, not stretched to it`);
  }
  rmSync(resolve(projectDir, 'sheets', 'scale'), { recursive: true });
  rmSync(resolve(projectDir, 'src', 'scale'), { recursive: true });
  rmSync(resolve(projectDir, 'assets', 'scale'), { recursive: true });

  // 5c. An option a command does not take is refused, not ignored: --stirct would otherwise run a check that is not strict.
  const typo = run(`npm run --silent check -- ${project} --stirct`);
  assert.ok(typo.code !== 0 && typo.stderr.includes('--stirct is not an option of npm run check.') && typo.stderr.includes('Did you mean --strict?'), `check refuses a misspelt option: ${typo.stderr}`);
  assert.notEqual(run(`npm run --silent inspect -- projects/${project}/assets/badge.png --bogus`).code, 0, 'inspect refuses an unknown option');

  // 5d. inspect warns about an image with nothing drawn, and only then.
  const emptyPng = join(tmpdir(), `diorama-empty-${process.pid}.png`);
  writeFileSync(emptyPng, transparentPng(8, 8));
  assert.ok(run(`npm run --silent inspect -- ${emptyPng}`).stdout.includes('⚠ nothing is drawn'), 'an empty image is flagged');
  assert.ok(!run(`npm run --silent inspect -- projects/${project}/assets/badge.png`).stdout.includes('nothing is drawn'), 'a drawn one is not');
  rmSync(emptyPng);

  // 6. inspect returns numbers for an official output.
  const inspected = JSON.parse(run(`npm run --silent inspect -- projects/${project}/assets/badge.png --json`).stdout);
  assert.equal(inspected.width, 32);
  assert.equal(inspected.height, 32);
  assert.ok(inspected.distinctOpaqueColors > 0, 'inspect must count opaque colors');

  // 7. An unknown command is refused, and the CLI lists the commands it has.
  const unknown = run(`npx tsx apps/cli/cli.ts nope ${project}`);
  assert.ok(unknown.code !== 0 && unknown.stderr.includes('unknown command "nope"') && unknown.stderr.includes('npm run new-asset'), `an unknown command must be refused with the list of commands: ${unknown.stderr}`);

  // 8. Named animations reach the atlas; an out-of-range index fails before any PNG is written.
  writeAsset(projectDir, 'strip', `import { defineAsset } from '@diorama/core';
import { Polygon } from '@diorama/draw';

export default defineAsset({
  width: 32,
  height: 32,
  scale: 1,
  frames: 2,
  fps: 4,
  animations: { idle: [0, 1] },
  render({ ctx, frameIndex = 0 }) {
    Polygon.circle(8 + frameIndex * 2, { cx: 16, cy: 16 }).draw(ctx, { fill: '#2244ff' });
  },
});
`);
  const strip = run(`npm run --silent export -- ${project} strip --json`);
  assert.equal(strip.code, 0, `strip export failed: ${strip.stderr}`);
  const atlas = JSON.parse(readFileSync(resolve(projectDir, 'assets', 'strip.json'), 'utf8'));
  assert.deepEqual(atlas.meta.animations, { idle: [0, 1] }, 'atlas must carry the named animations');
  assert.equal(atlas.meta.frameCount, 2);

  writeAsset(projectDir, 'badstrip', `import { defineAsset } from '@diorama/core';

export default defineAsset({
  width: 32,
  height: 32,
  scale: 1,
  frames: 2,
  animations: { idle: [0, 5] },
  render({ ctx }) {},
});
`);
  const bad = run(`npm run --silent export -- ${project} badstrip`);
  assert.notEqual(bad.code, 0, 'an out-of-range animation index must fail the export');
  assert.ok(!existsSync(resolve(projectDir, 'assets', 'badstrip.png')), 'a failed animation must not leave a PNG behind');

  // 9. --help on a subcommand prints its usage and exits 0; without a command it lists them all.
  const help = run('npm run --silent new-asset -- --help');
  assert.equal(help.code, 0, '--help must exit 0');
  assert.ok(help.stdout.includes('--frames') && help.stdout.includes('volume|rig'), '--help must describe the options of the two engines');
  const overview = run('npx tsx apps/cli/cli.ts --help');
  assert.ok(overview.code === 0 && overview.stdout.includes('npm run scenery-items') && overview.stdout.includes('npm run export'), `--help lists the commands: ${overview.stdout}`);

  console.log('✔ export (incl. --mockup, the scale and named animations), inspect and --help behave as documented.\n');
} finally {
  rmSync(projectDir, { recursive: true, force: true });
}
