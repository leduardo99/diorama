import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { roleOf } from '../../apps/viewer/src/lib/asset-role';
import { cli, run } from './helpers';

console.log('🧪 Checking new-asset (volume and rig), check on a new project, and list...\n');

const project = `zz-cli-asset-${Date.now()}`;
const projectDir = resolve('projects', project);

try {
  assert.equal(run(`npm run --silent new-project -- ${project}`).code, 0, 'new-project must create the project the scaffolds go into');

  // 2. new-asset: volume is the default engine; the drawing in src/<subpath>.ts (a named export), the sheet in
  // sheets/<subpath>.ts (one line re-exporting it); space-separated values; refusal to overwrite.
  const asset = run(`npm run --silent new-asset -- ${project} props/barrel --size 96x64`);
  assert.equal(asset.code, 0, `new-asset failed: ${asset.stderr}`);
  const assetFile = readFileSync(resolve(projectDir, 'src', 'props', 'barrel.ts'), 'utf8');
  assert.ok(assetFile.includes('width: 96') && assetFile.includes('height: 64'), 'new-asset must honor --size');
  assert.ok(assetFile.includes("from '@diorama/volume'") && assetFile.includes('pivot: { x: 48, y: 50 }'), 'without --engine the asset is a volume asset with its pivot near the bottom');
  assert.ok(assetFile.includes('export const barrel = defineAsset({') && !assetFile.includes('export default'), 'the drawing is a named export of src/');
  assert.equal(readFileSync(resolve(projectDir, 'sheets', 'props', 'barrel.ts'), 'utf8'), "export { barrel as default } from '../../src/props/barrel';\n", 'the sheet is one re-export');
  assert.ok(asset.stdout.includes('The export is 192x128 per frame, 8 directions as rows'), `new-asset must say how big the export is: ${asset.stdout}`);
  assert.notEqual(
    run(`npm run --silent new-asset -- ${project} props/barrel --engine volume`).code,
    0,
    'new-asset must refuse an existing file',
  );

  // 2a. Volume assets: 8 facings by default, the theme's camera; --directions 1 for a piece that never turns; strips.
  const vol = run(`npm run --silent new-asset -- ${project} props/crate --engine volume --size 64x64`);
  assert.equal(vol.code, 0, `new-asset --engine volume failed: ${vol.stderr}`);
  const volFile = readFileSync(resolve(projectDir, 'src', 'props', 'crate.ts'), 'utf8');
  assert.ok(volFile.includes('directions: 8') && volFile.includes("from '../theme'") && volFile.includes('CAMERA.at(') && volFile.includes('scale: 2'), 'volume template uses 8 facings, the theme camera and scale 2');
  // The roles the template offers are the ones the viewer sorts by: none of them lands in "other".
  const offered = [...(/What this is to players and the viewer: ([^.]+)\./.exec(volFile)?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map(m => m[1]);
  assert.ok(offered.includes('prop') && offered.length >= 5, `the template lists the roles a volume sheet can say: ${offered}`);
  for (const role of offered) assert.notEqual(roleOf({ atlasInfo: { role } } as never), 'other', `the viewer knows the role '${role}' the template offers`);
  assert.equal(run(`npm run --silent new-asset -- ${project} marks/rune --directions 1 --frames 4 --fps 8`).code, 0);
  const rune = readFileSync(resolve(projectDir, 'src', 'marks', 'rune.ts'), 'utf8');
  assert.ok(!rune.includes('directions:') && rune.includes('frames: 4') && rune.includes('fps: 8') && rune.includes('frameIndex'), 'one facing writes no directions; frames and fps make a strip');
  // Only the two engines of Diorama; a rejected command leaves no file.
  for (const engine of ['sprite', 'nope']) {
    const refused = run(`npm run --silent new-asset -- ${project} flat --engine ${engine}`);
    assert.ok(refused.code !== 0 && refused.stderr.includes('"volume" or "rig"'), `--engine ${engine} must be refused and name the engines: ${refused.stderr}`);
  }
  assert.notEqual(run(`npm run --silent new-asset -- ${project} flat --directions 0`).code, 0, '--directions must be a whole number, 1 or more');
  const badName = run(`npm run --silent new-asset -- ${project} props/Big_Crate`);
  assert.ok(badName.code !== 0 && badName.stderr.includes('kebab-case'), `a subpath that is not kebab-case must be refused: ${badName.stderr}`);
  assert.ok(!existsSync(resolve(projectDir, 'src', 'flat.ts')) && !existsSync(resolve(projectDir, 'sheets', 'flat.ts')) && !existsSync(resolve(projectDir, 'sheets', 'props', 'Big_Crate.ts')), 'a rejected command must not leave a file');

  // 2c. Rig assets: the first clip of a character creates its src/<folder>/character.ts (defineCharacter with
  // the theme's first VOLUMES key in mannequinSkin, cell and pivot fitting the skeleton); every
  // clip sheet (sheets/<folder>/<clip>.ts) is one line exporting character.sheet('<key>').
  const charDir = (name: string) => resolve(projectDir, 'src', 'characters', name);
  const clipSheet = (name: string, clip: string) => resolve(projectDir, 'sheets', 'characters', name, `${clip}.ts`);
  const rig = run(`npm run --silent new-asset -- ${project} characters/knight/walk --engine rig`);
  assert.equal(rig.code, 0, `new-asset --engine rig failed: ${rig.stderr}`);
  const knight = readFileSync(resolve(charDir('knight'), 'character.ts'), 'utf8');
  assert.ok(knight.includes('defineCharacter({') && knight.includes("name: 'knight'") && knight.includes('mannequinSkin(VOLUMES.cloth)'), 'the character wraps the first theme material in mannequinSkin');
  assert.ok(knight.includes("from '../../theme'") && knight.includes('camera: CAMERA') && knight.includes('diorama-rig skill'), 'the character reads the theme camera and points at the skill');
  assert.ok(knight.includes('humanoid()') && knight.includes("walk: locomotion(skeleton, 'walk')"), 'the first clip is a humanoid walk keyed by the file name');
  assert.ok(knight.includes('width: 96') && knight.includes('height: 112') && knight.includes('pivot: { x: 48, y: 96 }'), 'humanoid cell is 96x112 with the feet at 48,96');
  assert.ok(knight.includes('frames: 8') && knight.includes('directions: 8'), 'rig template defaults to 8 frames and 8 facings');
  const knightWalk = readFileSync(clipSheet('knight', 'walk'), 'utf8');
  assert.ok(knightWalk.includes("from '../../../src/characters/knight/character'") && knightWalk.includes("character.sheet('walk')"), 'a clip sheet only exports its sheet of the character in src/');
  assert.ok(!existsSync(resolve(charDir('knight'), 'walk.ts')), 'nothing of a clip sheet is written into src/');
  const rigPup = run(`npm run --silent new-asset -- ${project} characters/pup/walk --engine rig --skeleton quadruped --frames 4 --directions 4`);
  assert.equal(rigPup.code, 0, `new-asset --engine rig --skeleton quadruped failed: ${rigPup.stderr}`);
  const pupChar = readFileSync(resolve(charDir('pup'), 'character.ts'), 'utf8');
  assert.ok(pupChar.includes('quadruped()') && pupChar.includes('width: 112') && pupChar.includes('height: 96') && pupChar.includes('pivot: { x: 56, y: 72 }'), 'quadruped cell is 112x96 with the feet at 56,72');
  assert.ok(pupChar.includes('frames: 4') && pupChar.includes('directions: 4'), 'rig template honors --frames and --directions');
  // A second clip of an existing character leaves character.ts alone and says what to add.
  const pupBite = run(`npm run --silent new-asset -- ${project} characters/pup/bite --engine rig --clip attack`);
  assert.equal(pupBite.code, 0, pupBite.stderr);
  assert.ok(pupBite.stdout.includes("'bite': bite(skeleton)") && readFileSync(resolve(charDir('pup'), 'character.ts'), 'utf8') === pupChar, 'a second clip is added by hand to clips');
  assert.ok(pupBite.stdout.includes("import { bite } from '@diorama/rig'") && !pupBite.stdout.includes('ignored'), `the line names the import as a named one, and nothing was ignored: ${pupBite.stdout}`);
  // An option that only shapes a new character is said to be ignored when it was given, and only then.
  const pupHit = run(`npm run --silent new-asset -- ${project} characters/pup/hit --engine rig --frames 6`);
  assert.ok(pupHit.code === 0 && pupHit.stdout.includes('--frames was ignored: the character already sets it.') && !pupHit.stdout.includes('--size'), `only --frames is named: ${pupHit.stdout}`);
  rmSync(clipSheet('pup', 'hit'));
  assert.ok(readFileSync(clipSheet('pup', 'bite'), 'utf8').includes("character.sheet('bite')"), 'and gets its sheet');
  writeFileSync(resolve(charDir('pup'), 'character.ts'), pupChar.replace(/import \{ ([^}]*) \} from '@diorama\/rig';/, "import { bite, $1 } from '@diorama/rig';").replace('  clips: {\n', '  clips: {\n    bite: bite(skeleton),\n'), 'utf8');
  assert.equal(run(`npm run --silent new-asset -- ${project} characters/imp/idle --engine rig --size 80x100`).code, 0);
  const imp = readFileSync(resolve(charDir('imp'), 'character.ts'), 'utf8');
  assert.ok(imp.includes('idle: idle(skeleton)') && imp.includes('width: 80') && imp.includes('pivot: { x: 40, y: 86 }'), 'the clip preset follows the file name, and --size scales the pivot with the cell');
  for (const [target, flags, why] of [
    ['characters/bad', '--skeleton bird', 'an unknown skeleton'],
    ['characters/bad', '--clip fly', 'an unknown clip'],
    ['characters/bad', '--fps 8', '--fps (the clip sets the playback speed)'],
    ['lonely', '', 'a clip without a character folder'],
    ['characters/ogre/Walk_Fast', '', 'a clip key that is not lowercase-dashed'],
  ]) {
    assert.notEqual(run(`npm run --silent new-asset -- ${project} ${target} --engine rig ${flags}`).code, 0, `rig must reject ${why}`);
  }
  assert.ok(!existsSync(resolve(projectDir, 'sheets', 'characters', 'bad.ts')) && !existsSync(resolve(projectDir, 'src', 'characters', 'character.ts')) && !existsSync(charDir('ogre')) && !existsSync(resolve(projectDir, 'sheets', 'characters', 'ogre')), 'a rejected rig command must not leave a file');
  assert.notEqual(run(`npm run --silent new-asset -- ${project} flat --engine volume --skeleton humanoid`).code, 0, '--skeleton must be refused outside --engine rig');
  assert.notEqual(run(`npm run --silent new-asset -- ${project} flat --clip walk`).code, 0, '--clip must be refused outside --engine rig');
  // A theme with no VOLUMES material leaves a TODO instead of guessing a key.
  const bare = `${project}-novol`;
  const bareDir = resolve('projects', bare);
  assert.equal(run(`npm run --silent new-project -- ${bare}`).code, 0);
  try {
    writeFileSync(resolve(bareDir, 'src', 'theme.ts'), `import { Camera, type VolumeStyle } from '@diorama/volume';
export const PALETTES = { ink: '#000000' };
export const CAMERA = new Camera({ tilt: 48, heightBoost: 1.2, light: { azimuth: 140, elevation: 45, ambient: 0.35 } });
export const VOLUMES: Record<string, VolumeStyle> = {};
`, 'utf8');
    assert.equal(run(`npm run --silent new-asset -- ${bare} hero/walk --engine rig`).code, 0);
    const bareFile = readFileSync(resolve(bareDir, 'src', 'hero', 'character.ts'), 'utf8');
    assert.ok(bareFile.includes('TODO') && !bareFile.includes('VOLUMES.cloth'), 'a theme without a VOLUMES key must leave a TODO');
  } finally {
    rmSync(bareDir, { recursive: true, force: true });
  }

  // 2b. A freshly created project must type-check and follow the layout: the template theme may not depend on
  // missing files, and the scaffolds are thin sheets over src/. Not exported yet: warnings, unless --strict.
  const checked = run(`npm run --silent check -- ${project}`);
  assert.equal(checked.code, 0, `a new project must pass check: ${checked.stdout}`);
  assert.ok(checked.stdout.includes('layout follows docs/ARCHITECTURE.md') && checked.stdout.includes('not exported yet'), `check runs the layout rules too: ${checked.stdout}`);
  assert.notEqual(run(`npm run --silent check -- ${project} --strict`).code, 0, 'with --strict, sheets without an export fail');

  // 3. list --json reports the sheets, and where the project lives.
  const listed = JSON.parse(run(`npm run --silent list -- ${project} --json`).stdout);
  assert.deepEqual(listed.projects[0].sheets, ['characters/imp/idle', 'characters/knight/walk', 'characters/pup/bite', 'characters/pup/walk', 'marks/rune', 'props/barrel', 'props/crate']);
  assert.equal(listed.projects[0].dir, `projects/${project}`);
  // examples/<name> names the sample explicitly, whether or not a copy is in projects/ (where a bare name looks first: both
  // states are checked in a miniature repository in cli-example.test.ts).
  const sampleListed = JSON.parse(run('npm run --silent list -- examples/soulkeeper --json').stdout).projects[0];
  assert.deepEqual([sampleListed.project, sampleListed.dir, sampleListed.sample], ['soulkeeper', 'examples/soulkeeper', true], 'examples/<name> is the sample, labelled as one');
  assert.equal(listed.projects[0].sample, false, 'a project of projects/ is not a sample');
  const everyProject = cli(['list']);
  assert.ok(everyProject.stdout.includes('soulkeeper examples/soulkeeper sample (npm run example copies it into projects/)'), `list shows the samples, labelled: ${everyProject.stdout.split('\n').filter(line => line.includes('soulkeeper')).join(' | ')}`);
  assert.ok(JSON.parse(run('npm run --silent list -- --json').stdout).projects.some((p: { dir: string; sample: boolean }) => p.dir === 'examples/soulkeeper' && p.sample), 'and --json marks them');
  const missingProject = run('npm run --silent list -- zz-no-such-project');
  assert.ok(missingProject.code !== 0 && missingProject.stderr.includes('projects/ or examples/') && missingProject.stderr.includes('soulkeeper (examples)'), `an unknown project lists the ones there are, the samples too: ${missingProject.stderr}`);
  // projects/<name> is how the viewer names a project: the answer is about projects/ alone, the viewer has no samples.
  for (const missing of [cli(['gear-items', 'projects/zz-no-such-project']), run('npm run --silent export -- projects/zz-no-such-project')]) {
    assert.ok(missing.code !== 0 && /[Pp]roject "zz-no-such-project" does not exist in projects\/\./.test(missing.stderr) && !missing.stderr.includes('examples'), `a missing project of projects/ is not answered with the samples: ${missing.stderr}`);
  }

  console.log('✔ new-asset (volume and rig) writes thin sheets over src/ and refuses what it cannot make, a new project checks clean, and list reports the sheets.\n');
} finally {
  rmSync(projectDir, { recursive: true, force: true });
}
