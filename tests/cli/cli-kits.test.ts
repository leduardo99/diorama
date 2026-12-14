import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodePng } from '../../apps/cli/png';
import { run } from './helpers';

console.log('🧪 Checking new-kit and the generators, export (--changed, --jobs, --progress, --trim, no type check) and check (determinism)...\n');

const kitsProject = `zz-cli-kits-${Date.now()}`;
const kitsDir = resolve('projects', kitsProject);
const bareKitsProject = `${kitsProject}-nospace`;
const bareKitsDir = resolve('projects', bareKitsProject);

try {
  // 11. new-kit: each kit's catalog.ts, index.ts and first piece, on a project with a space profile; the generator commands,
  // new-scene and the export work on them, and the project passes check --strict once exported.
  assert.equal(run(`npm run --silent new-project -- ${kitsProject} --genre jrpg`).code, 0);
  const kitFile = (kit: string, name: string) => resolve(kitsDir, 'src', kit, name);
  const firstPieces: [string, string, string, string][] = [
    // kit, family file, generator command, generated sheet
    ['scenery', 'props.ts', 'scenery-items', 'scenery/crate'],
    ['gear', 'heads.ts', 'gear-items', 'gear/helm'],
    ['vfx', 'bursts.ts', 'vfx-items', 'vfx/spark'],
    ['items', 'gems.ts', 'item-icons', 'icons/gem'],
  ];
  for (const [kit, family] of firstPieces) {
    const made = run(`npm run --silent new-kit -- ${kitsProject} ${kit}`);
    assert.equal(made.code, 0, `new-kit ${kit} failed: ${made.stderr}`);
    for (const name of ['catalog.ts', 'index.ts', family]) assert.ok(existsSync(kitFile(kit, name)), `new-kit ${kit} writes src/${kit}/${name}`);
  }
  const sceneryCatalog = readFileSync(kitFile('scenery', 'catalog.ts'), 'utf8');
  assert.ok(sceneryCatalog.includes('space: SPACE') && sceneryCatalog.includes("from '../space'") && sceneryCatalog.includes("defaultMaterials: { wood: 'wood' }"), 'the scenery catalog reads the space profile and maps its role to a theme material');
  assert.ok(readFileSync(kitFile('gear', 'catalog.ts'), 'utf8').includes("id: 'mannequin'") && existsSync(kitFile('gear', 'bodies.ts')), 'the gear kit has a wearer from the start');
  // An existing kit is never overwritten without --force; --force rewrites the kit's files.
  const refusedKit = run(`npm run --silent new-kit -- ${kitsProject} scenery`);
  assert.ok(refusedKit.code !== 0 && refusedKit.stderr.includes('already has a kit') && refusedKit.stderr.includes('--force'), `new-kit must refuse an existing kit: ${refusedKit.stderr}`);
  const propsSource = readFileSync(kitFile('scenery', 'props.ts'), 'utf8');
  writeFileSync(kitFile('scenery', 'props.ts'), `${propsSource}// edited\n`, 'utf8');
  assert.ok(readFileSync(kitFile('scenery', 'catalog.ts'), 'utf8') === sceneryCatalog, 'a refused new-kit changes nothing');
  assert.equal(run(`npm run --silent new-kit -- ${kitsProject} scenery --force`).code, 0);
  assert.equal(readFileSync(kitFile('scenery', 'props.ts'), 'utf8'), propsSource, '--force rewrites the kit');
  const badKit = run(`npm run --silent new-kit -- ${kitsProject} weapons`);
  assert.ok(badKit.code !== 0 && badKit.stderr.includes('"scenery", "gear", "vfx" or "items"'), `an unknown kit is refused with the four kinds: ${badKit.stderr}`);
  for (const [kit, , command, sheet] of firstPieces) {
    const generated = run(`npm run --silent ${command} -- ${kitsProject}`);
    assert.equal(generated.code, 0, `${command} must work on a new ${kit} kit: ${generated.stderr}`);
    assert.ok(existsSync(resolve(kitsDir, 'sheets', `${sheet}.ts`)), `${command} writes sheets/${sheet}.ts`);
  }
  mkdirSync(resolve(kitsDir, 'review', 'temp'), { recursive: true });
  const sceneFile = resolve(kitsDir, 'review', 'temp', 'yard.json');
  // jrpg puts walls on cell borders: the walls grid is one larger each way.
  writeFileSync(sceneFile, JSON.stringify({ cols: 2, rows: 2, floor: [[null, null], [null, null]], walls: [[null, null, null], [null, null, null], [null, null, null]], props: [{ piece: 'crate', col: 0, row: 0 }] }), 'utf8');
  const scene = run(`npm run --silent new-scene -- ${kitsProject} yard --scene ${sceneFile}`);
  assert.equal(scene.code, 0, `new-scene must work on a new scenery kit: ${scene.stderr}`);
  const kitExport = run(`npm run --silent export -- ${kitsProject} scenery/ gear/ vfx/ icons/ scenes/ --json`);
  assert.equal(kitExport.code, 0, `the new kits must export: ${kitExport.stderr}`);
  const kitSummary = JSON.parse(kitExport.stdout);
  assert.deepEqual([kitSummary.typeCheck, kitSummary.successCount, kitSummary.failCount], ['unchecked', 5, 0], 'the export runs no type check: nothing has checked this project yet, and it writes every sheet');
  const kitsStrict = run(`npm run --silent check -- ${kitsProject} --strict`);
  assert.equal(kitsStrict.code, 0, `a project with the four new kits passes check --strict after an export: ${kitsStrict.stdout}`);

  // 11b. --changed exports the sheets whose image is missing or older than their code, and nothing else. The code is the
  // sheet and the local files it imports, however deep: vfx/spark reaches src/vfx/bursts.ts through src/vfx/catalog.ts.
  const kitSheets = ['gear/helm', 'icons/gem', 'scenery/crate', 'scenes/yard', 'vfx/spark'];
  assert.deepEqual(kitSummary.outputs.map((o: { asset: string }) => o.asset), kitSheets, 'the summary lists the sheets by path, however the renders finish');
  const stampAll = (dir: string, secondsAgo: number) => {
    const at = Date.now() / 1000 - secondsAgo;
    for (const rel of readdirSync(dir, { recursive: true }) as string[]) {
      if (statSync(resolve(dir, rel)).isFile()) utimesSync(resolve(dir, rel), at, at);
    }
  };
  // Times are set, not waited for: the code an hour old, the exports half an hour old (the second of slack does not matter).
  stampAll(resolve(kitsDir, 'src'), 3600);
  stampAll(resolve(kitsDir, 'sheets'), 3600);
  stampAll(resolve(kitsDir, 'assets'), 1800);
  // The style lock is what the theme imports, so it is part of the code the images are compared with: an edit of it makes every sheet stale.
  const lockTime = Date.now() / 1000 - 3600;
  utimesSync(resolve(kitsDir, 'style.lock.json'), lockTime, lockTime);
  const exportChanged = (paths = '') => {
    const result = run(`npm run --silent export -- ${kitsProject} ${paths} --changed --json`);
    assert.equal(result.code, 0, `export --changed failed: ${result.stderr}`);
    return JSON.parse(result.stdout);
  };
  const nothing = exportChanged();
  assert.deepEqual([nothing.outputs, nothing.upToDate, nothing.typeCheck], [[], 5, 'unchecked'], 'with every image newer than its code --changed exports nothing, and needs no browser');
  const minuteAgo = Date.now() / 1000 - 60;
  utimesSync(kitFile('vfx', 'bursts.ts'), minuteAgo, minuteAgo);
  const helmPng = resolve(kitsDir, 'assets', 'gear', 'helm.png');
  const helmTime = statSync(helmPng).mtimeMs;
  const touched = exportChanged();
  assert.deepEqual([touched.outputs.map((o: { asset: string }) => o.asset), touched.upToDate, touched.typeCheck], [['vfx/spark'], 4, 'clean'], 'a file two imports down makes its sheet out of date, and only that one; the stamp of the check that ran before says the types are clean (the key is the content, which a touch does not change)');
  assert.equal(statSync(helmPng).mtimeMs, helmTime, 'an up-to-date sheet is not written again');
  assert.deepEqual(exportChanged().outputs, [], 'once exported, the sheet is up to date');
  rmSync(resolve(kitsDir, 'assets', 'icons', 'gem.png'));
  assert.deepEqual(exportChanged('icons/ scenery/').outputs.map((o: { asset: string }) => o.asset), ['icons/gem'], 'a sheet without its image is exported; paths narrow --changed as they narrow any export');

  // --jobs: the sheets render side by side in pages kept open, and any number of them writes the same files as one.
  const assetBytes = () => {
    const dir = resolve(kitsDir, 'assets');
    return new Map((readdirSync(dir, { recursive: true }) as string[]).filter(rel => statSync(resolve(dir, rel)).isFile()).sort().map(rel => [rel, readFileSync(resolve(dir, rel))]));
  };
  const exportJobs = (jobs: number) => {
    const result = run(`npm run --silent export -- ${kitsProject} --jobs ${jobs} --json`);
    assert.equal(result.code, 0, `export --jobs ${jobs} failed: ${result.stderr}`);
    return { summary: JSON.parse(result.stdout), files: assetBytes() };
  };
  const oneLane = exportJobs(1);
  const threeLanes = exportJobs(3);
  assert.deepEqual([...threeLanes.files.keys()], [...oneLane.files.keys()], '--jobs 3 writes the files --jobs 1 writes');
  for (const [rel, bytes] of oneLane.files) assert.ok(threeLanes.files.get(rel)!.equals(bytes), `assets/${rel} is the same byte for byte with --jobs 3 and --jobs 1`);
  assert.deepEqual(threeLanes.summary.outputs.map((o: { asset: string }) => o.asset), oneLane.summary.outputs.map((o: { asset: string }) => o.asset), 'and the summary is in the same order');
  assert.deepEqual(oneLane.summary.outputs.map((o: { asset: string }) => o.asset), kitSheets);
  // The tip to combine sheets with --grid is for a person at a terminal: a program reading the output through a pipe (the
  // viewer) never gets it.
  const piped = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('apps', 'cli', 'export.ts'), kitsProject, 'icons/', 'scenery/'], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined } });
  assert.ok(piped.status === 0 && piped.stdout.includes('Summary: 2 outputs'), `a piped export of two sheets works: ${piped.stdout} ${piped.stderr}`);
  assert.ok(!`${piped.stdout}${piped.stderr}`.includes('Tip:'), `through a pipe the export prints no tip about --grid: ${piped.stdout}`);
  // --progress: one JSON line on stderr per finished sheet, for the viewer's server; without it, no such line.
  assert.ok(!`${piped.stdout}${piped.stderr}`.includes('"diorama":"progress"'), 'without --progress the output has no progress line');
  const tracked = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('apps', 'cli', 'export.ts'), kitsProject, 'icons/', 'scenery/', '--progress'], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined } });
  assert.equal(tracked.status, 0, `export --progress failed: ${tracked.stderr}`);
  assert.ok(!tracked.stdout.includes('"diorama":"progress"'), 'the progress lines go to stderr, never stdout');
  const progressLines = tracked.stderr.split('\n').filter(line => line.startsWith('{"diorama":"progress"')).map(line => JSON.parse(line));
  const exportedSheets = [...tracked.stdout.matchAll(/✔ (\S+)\.png/g)].map(m => m[1]).sort();
  assert.equal(exportedSheets.length, 2, `two sheets exported: ${tracked.stdout}`);
  assert.deepEqual(progressLines.map(p => [p.done, p.total]), [[1, 2], [2, 2]], `one line per sheet, counting up to the sheets it exports: ${tracked.stderr}`);
  assert.deepEqual(progressLines.map(p => p.sheet).sort(), exportedSheets, 'each line names the sheet that finished');
  // --trim: every frame cut to its drawn pixels and packed in pages no larger than --max-page. Put back at (ox, oy) in a
  // cell of cellW × cellH, each frame is the untrimmed export's cell pixel for pixel; extra pages belong to their sheet
  // (no orphan); an untrimmed export after it removes them.
  const trimmedRun = run(`npm run --silent export -- ${kitsProject} --trim --max-page 128 --json`);
  assert.equal(trimmedRun.code, 0, `export --trim failed: ${trimmedRun.stderr}`);
  const trimSummary = JSON.parse(trimmedRun.stdout);
  assert.ok(trimSummary.trim?.sheets > 0 && trimSummary.trim.after < trimSummary.trim.before, `the summary reports the bytes before and after: ${JSON.stringify(trimSummary.trim)}`);
  let multiPage = 0;
  let trimmedSheets = 0;
  for (const [rel, bytes] of oneLane.files) {
    if (!rel.endsWith('.json')) continue;
    const before = JSON.parse(bytes.toString('utf8'));
    const after = JSON.parse(readFileSync(resolve(kitsDir, 'assets', rel), 'utf8'));
    if (!after.meta.trimmed) continue;
    trimmedSheets++;
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
    const untrimmed = decodePng(oneLane.files.get(rel.replace(/\.json$/, '.png'))!);
    const pages = ((after.meta.pages as string[] | undefined) ?? [after.meta.image]).map(file => decodePng(readFileSync(resolve(kitsDir, 'assets', dir + file))));
    if (pages.length > 1) multiPage++;
    for (const page of pages) assert.ok(page.width <= 128 && page.height <= 128, `${rel}: a page is ${page.width} × ${page.height}, at most --max-page`);
    for (const [name, cell] of Object.entries<{ x: number; y: number; width: number; height: number }>(before.frames)) {
      const cut = after.frames[name];
      const page = pages[cut.page ?? 0];
      assert.deepEqual([cut.cellW, cut.cellH], [cell.width, cell.height], `${rel} ${name}: the frame says its cell's size`);
      for (let y = 0; y < cell.height; y++) {
        for (let x = 0; x < cell.width; x++) {
          const inPiece = x >= cut.ox && x < cut.ox + cut.width && y >= cut.oy && y < cut.oy + cut.height;
          const at = ((cell.y + y) * untrimmed.width + cell.x + x) * untrimmed.channels;
          const want = untrimmed.pixels[at + 3];
          const got = inPiece ? page.pixels[((cut.y + y - cut.oy) * page.width + cut.x + x - cut.ox) * 4 + 3] : 0;
          assert.equal(got, want, `${rel} ${name}: alpha at ${x},${y} of its cell`);
          if (want > 0) assert.deepEqual([...page.pixels.subarray(((cut.y + y - cut.oy) * page.width + cut.x + x - cut.ox) * 4, ((cut.y + y - cut.oy) * page.width + cut.x + x - cut.ox) * 4 + 3)], [...untrimmed.pixels.subarray(at, at + 3)], `${rel} ${name}: colour at ${x},${y}`);
        }
      }
    }
  }
  assert.ok(trimmedSheets > 0 && multiPage > 0, `some sheets were trimmed (${trimmedSheets}) and some split into pages (${multiPage})`);
  const trimmedLayout = run(`npm run --silent layout -- ${kitsProject} --json`);
  assert.ok(!trimmedLayout.stdout.includes('orphan'), `extra pages belong to their sheet: ${trimmedLayout.stdout}`);
  assert.equal(run(`npm run --silent export -- ${kitsProject}`).code, 0);
  const untrimmedAgain = assetBytes();
  assert.deepEqual([...untrimmedAgain.keys()], [...oneLane.files.keys()], 'an untrimmed export removes the extra pages a trimmed one wrote');
  for (const flags of ['--trim --grid', '--max-page 10', '--max-page big']) {
    assert.notEqual(run(`npm run --silent export -- ${kitsProject} icons/ ${flags}`).code, 0, `export ${flags} is refused`);
  }
  // Without a space profile the scenery catalog takes the theme's camera and a grid of its own.
  assert.equal(run(`npm run --silent new-project -- ${bareKitsProject}`).code, 0);
  for (const kit of ['scenery', 'vfx']) assert.equal(run(`npm run --silent new-kit -- ${bareKitsProject} ${kit}`).code, 0);
  assert.ok(readFileSync(resolve(bareKitsDir, 'src', 'scenery', 'catalog.ts'), 'utf8').includes('grid: Grid.fromScreen(CAMERA, 48, 36)'), 'no space profile: the theme camera and a 48 × 36 grid');
  const bareCheck = run(`npm run --silent check -- ${bareKitsProject}`);
  assert.equal(bareCheck.code, 0, `kits without a space profile type check: ${bareCheck.stdout}`);

  // 12. The export runs no type check (REND-03): a project with a type error that still runs is exported, with one line saying where the
  // check is; `typecheck` fails on the error and the export reports what its stamp says; --force is accepted and changes nothing.
  const brokenLine = propsSource.split('\n').length;
  writeFileSync(kitFile('scenery', 'props.ts'), `${propsSource}export const broken: number = 'not a number';\n`, 'utf8');
  const cratePng = resolve(kitsDir, 'assets', 'scenery', 'crate.png');
  rmSync(cratePng);
  const unchecked = run(`npm run --silent export -- ${kitsProject} scenery/`);
  assert.equal(unchecked.code, 0, `an export with a type error that still runs must succeed: ${unchecked.stderr}`);
  assert.ok(unchecked.stdout.includes(`Types not checked since the last edit: npm run typecheck -- ${kitsProject}`) && !unchecked.stdout.includes('nothing was exported'), `it says the types are unchecked, and how to check them: ${unchecked.stdout}`);
  assert.ok(existsSync(cratePng), 'the sheet is written');
  const typeFailed = run(`npm run --silent typecheck -- ${kitsProject}`);
  assert.notEqual(typeFailed.code, 0, 'typecheck fails on the type error');
  assert.ok(typeFailed.stdout.includes('1 type error(s)') && typeFailed.stdout.includes(`src/scenery/props.ts(${brokenLine},14): error TS2322`), `and prints it: ${typeFailed.stdout}`);
  rmSync(cratePng);
  const failedJson = run(`npm run --silent export -- ${kitsProject} scenery/ --json`);
  assert.equal(failedJson.code, 0, 'a project the stamp says has type errors is still exported');
  const failedReport = JSON.parse(failedJson.stdout);
  assert.ok(failedReport.typeCheck === 'failed' && failedReport.typeErrors.length === 1 && failedReport.outputs.length === 1, 'export --json carries the type errors the stamp holds, and the output');
  rmSync(cratePng);
  const forced = run(`npm run --silent export -- ${kitsProject} scenery/ --force`);
  assert.equal(forced.code, 0, `--force is accepted: ${forced.stderr}`);
  assert.ok(forced.stdout.includes('--force is no longer needed') && existsSync(cratePng), 'and says it is no longer needed, and changes nothing');
  // scenery-test is a review render: it does not stop on the project's type errors.
  assert.equal(run(`npm run --silent scenery-test -- ${kitsProject} crate`).code, 0, 'scenery-test renders while the project has a type error');
  writeFileSync(kitFile('scenery', 'props.ts'), propsSource, 'utf8');

  // 13. check reports what makes an export non-deterministic, with the file, the line and what to use instead; comments do not count,
  // and color literals are allowed in src/theme.ts only.
  writeFileSync(kitFile('scenery', 'noise.ts'), [
    "// Math.random(), new Date() and '#ff0000' in a comment do not count.",
    '/** Nor rgba(0, 0, 0, 0.5) in a doc comment. */',
    'export const jitter = Math.random();',
    'export const stamp = Date.now() + performance.now();',
    'export const born = new Date();',
    "export const tint = { fill: '#ff0000', shade: `rgba(${jitter}, 2, 3, 0.5)` };",
    "export const label = 'Math.random in a string is not a call';",
    "import { createRng } from '@diorama/core';",
    "export const rolls = [createRng(), createRng('crate'), createRng(7)];",
    '',
  ].join('\n'), 'utf8');
  writeFileSync(resolve(kitsDir, 'sheets', 'swatch.ts'), "export default { color: 'hsl(10, 50%, 50%)' };\n", 'utf8');
  const noisy = run(`npm run --silent check -- ${kitsProject} --json`);
  assert.notEqual(noisy.code, 0, 'check must fail on non-deterministic code');
  const lint = JSON.parse(noisy.stdout).lint as { ok: boolean; issues: { rule: string; path: string; line: number; message: string }[] };
  const found = lint.issues.map(i => `${i.path}:${i.line}:${i.rule}`);
  assert.deepEqual(found, [
    'src/scenery/noise.ts:3:random',
    'src/scenery/noise.ts:4:clock',
    'src/scenery/noise.ts:4:clock',
    'src/scenery/noise.ts:5:clock',
    'src/scenery/noise.ts:6:color',
    'src/scenery/noise.ts:6:color',
    'src/scenery/noise.ts:9:random',
    'sheets/swatch.ts:1:color',
  ], 'each pattern is found once, in code and strings only, never in comments or src/theme.ts; a seeded createRng is fine');
  const say = (line: number, rule: string) => lint.issues.filter(i => i.line === line && i.rule === rule).map(i => i.message).join(' | ');
  assert.ok(say(3, 'random').startsWith('src/scenery/noise.ts:3: Math.random') && say(3, 'random').includes('createRng(seed)'), `Math.random points at createRng: ${say(3, 'random')}`);
  assert.ok(say(4, 'clock').includes('Date.now reads the clock') && say(4, 'clock').includes('performance.now reads the clock') && say(5, 'clock').includes('new Date') && say(5, 'clock').includes('frameIndex'), `the clock points at frameIndex and createRng: ${say(4, 'clock')}`);
  assert.ok(say(9, 'random').includes('createRng() without a seed'), `an unseeded createRng is reported: ${say(9, 'random')}`);
  assert.ok(say(6, 'color').includes('"#ff0000" is a raw color') && say(6, 'color').includes('"rgba(...)"') && say(6, 'color').includes('src/theme.ts'), `raw colors point at the theme: ${say(6, 'color')}`);
  assert.ok(noisy.stdout.includes('"ok": false') && run(`npm run --silent check -- ${kitsProject}`).stdout.includes('8 determinism problem(s)'), 'the text report counts them');
  rmSync(kitFile('scenery', 'noise.ts'));
  rmSync(resolve(kitsDir, 'sheets', 'swatch.ts'));
  // The sample is deterministic.
  const sampleCheck = JSON.parse(run('npm run --silent check -- examples/soulkeeper --json').stdout);
  assert.ok(sampleCheck.lint.ok && sampleCheck.lint.issues.length === 0 && sampleCheck.projectErrors.length === 0, `examples/soulkeeper passes the type check and the determinism lint: ${JSON.stringify(sampleCheck.projectErrors.slice(0, 3))} ${JSON.stringify(sampleCheck.lint.issues.slice(0, 3))}`);

  console.log('✔ new-kit, the generators, new-scene, export (--changed, --jobs, --progress, --trim, no type check, --force), typecheck and check (types and determinism) behave as documented.\n');
} finally {
  rmSync(kitsDir, { recursive: true, force: true });
  rmSync(bareKitsDir, { recursive: true, force: true });
}
