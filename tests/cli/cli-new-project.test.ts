import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStyleLock } from '@diorama/schema';
import { cliArgs } from '../../apps/server/src/cli-args';
import { SPACE_PRESETS } from '@diorama/volume';
import { run } from './helpers';

console.log('🧪 Checking new-project (the layout, --style, --genre, every kind of game of the New dialog)...\n');

const project = `zz-cli-new-${Date.now()}`;
const projectDir = resolve('projects', project);

try {
  // new-project creates the layout (src/theme.ts, an empty sheets/, a .gitignore for review/) and refuses to overwrite it.
  const created = run(`npm run --silent new-project -- ${project}`);
  assert.equal(created.code, 0, `new-project failed: ${created.stderr}`);
  assert.ok(created.stdout.includes('--engine volume|rig'), `new-project must point at the two engines: ${created.stdout}`);
  assert.ok(created.stdout.includes('src/theme.ts, an empty sheets/') && !created.stdout.includes('STYLE.md,'), `without --style the summary names no STYLE.md: ${created.stdout}`);
  const theme = readFileSync(resolve(projectDir, 'src', 'theme.ts'), 'utf8');
  for (const token of ['export const PALETTES', 'export const RAMPS', 'export const CAMERA', 'export const VOLUMES']) {
    assert.ok(theme.includes(token), `the template theme must declare ${token.split(' ').pop()}`);
  }
  assert.deepEqual(readdirSync(resolve(projectDir, 'sheets')), [], 'sheets/ starts empty');
  assert.ok(/^review\/$/m.test(readFileSync(resolve(projectDir, '.gitignore'), 'utf8')), 'the project .gitignore ignores review/');
  assert.deepEqual(readdirSync(projectDir).filter(n => n !== '.DS_Store').sort(), ['.gitignore', 'sheets', 'src', 'style.lock.json'], 'a new project holds only src/, sheets/, its style.lock.json and its .gitignore');
  assert.ok(parseStyleLock(readFileSync(resolve(projectDir, 'style.lock.json'), 'utf8')).ok, 'the template\'s style lock fits its schema, and the new project\'s theme reads its colors from it');
  // LOCK-01: a new project is always 2.5D, and its lock is the template's, byte for byte.
  const lockText = readFileSync(resolve(projectDir, 'style.lock.json'), 'utf8');
  assert.equal(lockText, readFileSync(resolve('templates', 'project', 'style.lock.json'), 'utf8'), 'style.lock.json is the template\'s lock');
  const lock = parseStyleLock(lockText, 'style.lock.json');
  assert.ok(lock.ok && lock.value.direction === 'volume', 'the lock reads as a 2.5D (volume) lock');
  // --direction volume changes nothing; the removed flags are refused before anything is written, naming the flag.
  const volumeName = `${project}-volume`;
  const volumeDir = resolve('projects', volumeName);
  try {
    const volume = run(`npm run --silent new-project -- ${volumeName} --direction volume`);
    assert.equal(volume.code, 0, `--direction volume is accepted: ${volume.stderr}`);
    assert.equal(readFileSync(resolve(volumeDir, 'style.lock.json'), 'utf8'), lockText, '--direction volume gives the same lock');
  } finally {
    rmSync(volumeDir, { recursive: true, force: true });
  }
  const refusedName = `${project}-refused`;
  for (const [flag, value] of [['--direction', 'pixel'], ['--direction', 'painted'], ['--preset', 'pixel-32'], ['--palette', 'colors.hex']] as const) {
    const refused = run(`npm run --silent new-project -- ${refusedName} ${flag} ${value}`);
    assert.notEqual(refused.code, 0, `${flag} ${value} is refused`);
    assert.ok(refused.stderr.includes(flag) && refused.stderr.includes('2.5D'), `the message names ${flag} and says Diorama makes 2.5D assets only: ${refused.stderr}`);
    assert.ok(!existsSync(resolve('projects', refusedName)), `${flag} ${value} creates nothing`);
  }
  // The palette command is gone with its script.
  const palette = run('npm run --silent palette');
  assert.notEqual(palette.code, 0, 'npm run palette is no longer a script');
  assert.ok(!existsSync(resolve(projectDir, 'STYLE.md')), 'STYLE.md is optional and must not be created by default');
  assert.ok(!existsSync(resolve(projectDir, 'src', 'space.ts')), 'space.ts is only written with --genre');
  const withOptional = run(`npm run --silent new-project -- ${project}-opt --style`);
  assert.equal(withOptional.code, 0, `new-project --style failed: ${withOptional.stderr}`);
  const optionalDir = resolve('projects', `${project}-opt`);
  try {
    assert.ok(readFileSync(resolve(optionalDir, 'STYLE.md'), 'utf8').includes(`${project}-opt`), 'STYLE.md must carry the name');
    assert.ok(withOptional.stdout.includes('src/theme.ts, STYLE.md, an empty sheets/'), `the summary names the STYLE.md it wrote: ${withOptional.stdout}`);
  } finally {
    rmSync(optionalDir, { recursive: true, force: true });
  }
  const again = run(`npm run --silent new-project -- ${project}`);
  assert.notEqual(again.code, 0, 'new-project must refuse an existing project');
  // --genre writes the space profile from an engine preset; an unknown preset stops before anything is written.
  const badGenre = run(`npm run --silent new-project -- ${project}-genre --genre nope`);
  assert.notEqual(badGenre.code, 0, 'an unknown genre must fail');
  assert.ok(badGenre.stderr.includes('jrpg'), 'and list the presets');
  assert.ok(!existsSync(resolve('projects', `${project}-genre`)), 'without creating the project');
  const genreDir = resolve('projects', `${project}-genre`);
  try {
    assert.equal(run(`npm run --silent new-project -- ${project}-genre --genre tactics --character 64`).code, 0);
    const space = readFileSync(resolve(genreDir, 'src', 'space.ts'), 'utf8');
    assert.ok(space.includes("preset: 'tactics'") && space.includes('= 64;') && space.includes("from './theme'"), 'space.ts carries the preset and the character height, and reads the theme next to it');
  } finally {
    rmSync(genreDir, { recursive: true, force: true });
  }
  // The New dialog's kind of game, for every preset: the request becomes these arguments (apps/server/src/cli-args.ts), the
  // project gets that preset's space.ts and checks clean.
  for (const genre of Object.keys(SPACE_PRESETS)) {
    const name = `${project}-${genre}`;
    const dir = resolve('projects', name);
    try {
      const args = cliArgs({ command: 'new-project', name, genre, character: '72' });
      const made = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
      assert.equal(made.status, 0, `new-project from the dialog with ${genre} failed: ${made.stderr}`);
      const space = readFileSync(resolve(dir, 'src', 'space.ts'), 'utf8');
      assert.ok(space.includes(`preset: '${genre}'`) && space.includes('= 72;'), `${genre}: space.ts carries the preset and the height`);
      const checked = run(`npm run --silent check -- ${name}`);
      assert.equal(checked.code, 0, `${genre}: a new project checks clean: ${checked.stdout} ${checked.stderr}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log('✔ new-project writes the layout, refuses an existing project, and writes a space profile for every preset that checks clean.\n');
} finally {
  rmSync(projectDir, { recursive: true, force: true });
}
