/**
 * `npm run new-project -- <name> --direction pixel|painted|volume [--preset <id>]` (D-04): a pixel project starts from a size
 * preset written as its style lock, with no src/theme.ts, and passes `npm run check`; painted and volume keep the template and set
 * the lock's direction. A preset without the direction, an unknown preset and a space profile on a pixel project are refused before
 * anything is written. Run alone with `npx tsx tests/cli/new-project-direction.test.ts`.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStyleLock } from '@diorama/schema';
import { SPACE_PRESETS } from '@diorama/volume';

console.log('🧪 Checking new-project --direction and --preset ...\n');

const stem = `zz-px-${process.pid}`;
const names = ['', '-default', '-painted', '-volume', '-bare', '-bad', '-genre'].map((suffix) => `${stem}${suffix}`);

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs apps/cli/cli.ts in the repository without colors. Never throws: callers check the exit code. */
function cli(args: string[]): Result {
  const run = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('apps', 'cli', 'cli.ts'), ...args], {
    cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined },
  });
  return { code: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

const dirOf = (name: string) => resolve('projects', name);
const lockOf = (name: string) => {
  const parsed = parseStyleLock(readFileSync(resolve(dirOf(name), 'style.lock.json'), 'utf8'), 'style.lock.json');
  assert.ok(parsed.ok, `${name}: the written lock must read:\n${parsed.ok ? '' : parsed.lines.join('\n')}`);
  return parsed.value;
};

try {
  // Test 3: a pixel project is the preset as its lock, without a theme, and passes check.
  const pixel = cli(['new-project', names[0], '--direction', 'pixel', '--preset', 'pixel-32']);
  assert.equal(pixel.code, 0, `new-project --direction pixel failed:\n${pixel.stdout}${pixel.stderr}`);
  const preset = readFileSync(resolve('templates', 'presets', 'pixel-32.json'), 'utf8');
  assert.equal(readFileSync(resolve(dirOf(names[0]), 'style.lock.json'), 'utf8'), preset, 'style.lock.json is the pixel-32 preset, byte for byte');
  const lock = lockOf(names[0]);
  assert.equal(lock.direction, 'pixel');
  assert.equal(lock.pixel?.size, 32);
  assert.ok('skin.2' in lock.palette.tokens, 'tokens are dotted ramp names such as skin.2');
  assert.equal(existsSync(resolve(dirOf(names[0]), 'src', 'theme.ts')), false, 'a pixel project has no src/theme.ts');
  assert.ok(existsSync(resolve(dirOf(names[0]), 'sheets')), 'it has an empty sheets/');
  const ignore = readFileSync(resolve(dirOf(names[0]), '.gitignore'), 'utf8');
  assert.ok(ignore.includes('review/') && ignore.includes('.diorama/'), `.gitignore covers review/ and .diorama/:\n${ignore}`);
  assert.ok(pixel.stdout.includes('style-lock -- show'), `the output points at the next step:\n${pixel.stdout}`);
  const checked = cli(['check', names[0]]);
  assert.equal(checked.code, 0, `check on a new pixel project must exit 0:\n${checked.stdout}${checked.stderr}`);

  // Only the direction: the default size preset.
  const byDefault = cli(['new-project', names[1], '--direction', 'pixel']);
  assert.equal(byDefault.code, 0, `new-project --direction pixel failed:\n${byDefault.stdout}${byDefault.stderr}`);
  assert.equal(readFileSync(resolve(dirOf(names[1]), 'style.lock.json'), 'utf8'), preset, 'the default preset is pixel-32');

  // painted and volume keep the template and its theme, and set the direction of the lock.
  for (const [name, direction] of [[names[2], 'painted'], [names[3], 'volume']] as const) {
    const made = cli(['new-project', name, '--direction', direction]);
    assert.equal(made.code, 0, `new-project --direction ${direction} failed:\n${made.stdout}${made.stderr}`);
    assert.equal(lockOf(name).direction, direction);
    assert.ok(existsSync(resolve(dirOf(name), 'src', 'theme.ts')), `${direction} keeps src/theme.ts`);
    assert.equal(cli(['check', name]).code, 0, `check on a new ${direction} project must exit 0`);
  }
  const bare = cli(['new-project', names[4]]);
  assert.equal(bare.code, 0, bare.stderr);
  assert.equal(lockOf(names[4]).direction, 'volume', 'without --direction the template is unchanged');

  // Test 4: refusals, each before anything is written.
  const alone = cli(['new-project', names[5], '--preset', 'pixel-32']);
  assert.notEqual(alone.code, 0, '--preset without --direction pixel is refused');
  assert.ok(alone.stderr.includes('--preset') && alone.stderr.includes('--direction pixel'), `the message names both options:\n${alone.stderr}`);
  const painted = cli(['new-project', names[5], '--direction', 'painted', '--preset', 'pixel-32']);
  assert.notEqual(painted.code, 0, '--preset on a painted project is refused');
  const unknown = cli(['new-project', names[5], '--direction', 'pixel', '--preset', 'pixel-99']);
  assert.notEqual(unknown.code, 0, 'an unknown preset is refused');
  const ids = readdirSync(resolve('templates', 'presets')).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5));
  assert.ok(ids.includes('pixel-32'), 'the default preset is there');
  for (const id of ids) assert.ok(unknown.stderr.includes(id), `the message lists ${id}:\n${unknown.stderr}`);
  const badDirection = cli(['new-project', names[5], '--direction', 'cartoon']);
  assert.notEqual(badDirection.code, 0);
  assert.ok(badDirection.stderr.includes('pixel, painted or volume'), badDirection.stderr);
  const genre = cli(['new-project', names[6], '--direction', 'pixel', '--genre', Object.keys(SPACE_PRESETS)[0]]);
  assert.notEqual(genre.code, 0, 'a space profile needs a theme, so it is refused on a pixel project');
  const left = readdirSync(resolve('projects')).filter((entry) => entry === names[5] || entry === names[6]);
  assert.deepEqual(left, [], 'a refused command writes nothing');
} finally {
  for (const name of names) rmSync(dirOf(name), { recursive: true, force: true });
}

console.log('✨ The new-project direction tests passed.\n');
