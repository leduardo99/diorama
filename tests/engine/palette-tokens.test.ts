/**
 * LOCK-02 (D-03, D-07, D-43, D-44): every versioned project draws its colors from its style lock. The migration moved no color
 * (the values a theme builds are the ones it had), a theme that wears a lock is refused raw colors, and a token deleted from
 * the lock while code still names it fails `npm run check` with the file and line of each use.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { rampOf } from '@diorama/core';
import { parseStyleLock } from '@diorama/schema';
import { formatStyleLock, lockFromTheme } from '../../apps/cli/commands/style-lock.js';
import { canonicalJson, sha256 } from '../../apps/cli/hashing.js';
import { lintSource } from '../../apps/cli/lint.js';
import * as sample from '../../examples/soulkeeper/src/theme.js';
import * as fixtures from '../../tests/fixtures/primitives/src/theme.js';
import * as template from '../../templates/project/src/theme.js';

console.log('🧪 Checking the palette tokens ...\n');

const ROOT = resolve('.');
const readLock = (project: string) => {
  const parsed = parseStyleLock(readFileSync(join(ROOT, project, 'style.lock.json'), 'utf8'), `${project}/style.lock.json`);
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.lines.join('\n'));
  return parsed.value;
};

type Theme = { PALETTES: Record<string, string>; RAMPS: Record<string, { lit: string; base: string; dark: string }> };
const projects: [string, Theme][] = [
  ['examples/soulkeeper', sample as unknown as Theme],
  ['tests/fixtures/primitives', fixtures as unknown as Theme],
  ['templates/project', template as unknown as Theme],
];

/** The ramps that only the lock's materials name (`materials`), with their tokens: a theme reaches them through `materialStyle`, so its RAMPS do not list them. */
const materialRamps = (lock: ReturnType<typeof readLock>, theme: Theme) => new Set(Object.values(lock.materials ?? {}).map((m) => m.ramp).filter((name) => !(name in theme.RAMPS)));
const materialTokens = (lock: ReturnType<typeof readLock>, theme: Theme) => new Set([...materialRamps(lock, theme)].flatMap((name) => lock.palette.ramps[name]));

// Test 6: the theme builds from the lock exactly what the lock says, and what the sample had before the migration it still has.
for (const [project, theme] of projects) {
  const lock = readLock(project);
  assert.deepEqual({ ...theme.PALETTES }, lock.palette.tokens, `${project}: PALETTES is the lock's tokens, in its order`);
  for (const [name, ramp] of Object.entries(theme.RAMPS)) {
    assert.deepEqual(rampOf(lock, name), [ramp.dark, ramp.base, ramp.lit], `${project}: ramp ${name} is the lock's, dark to light`);
  }
  const legacy = Object.keys(lock.palette.ramps).filter((name) => !materialRamps(lock, theme).has(name));
  assert.deepEqual(legacy, Object.keys(theme.RAMPS), `${project}: one ramp per RAMPS entry, besides those of the lock's materials`);
  assert.deepEqual(legacy.filter((name) => lock.palette.ramps[name].length !== 3), [], `${project}: a legacy ramp is dark, base, lit`);
}
const BEFORE_THE_LOCK = {
  'examples/soulkeeper': '94b5e42bdda5f3bfc50847c2c39c6c3a83c457baabdf98ff5a8e9aafef950199',
  'tests/fixtures/primitives': 'f8025903a0fd89f608fd610af2445e7feb99b28d8e9ea461a952c2473dd52175',
  'templates/project': 'f8025903a0fd89f608fd610af2445e7feb99b28d8e9ea461a952c2473dd52175',
} as const;
/** The tokens the migration added: colors that were written inside RAMPS, VOLUMES or the interface palette instead of PALETTES. */
const ADDED = new Set(['accentDark', 'furPaleLit', 'shieldLit', 'maneDark', 'bloodLit', 'blood', 'bloodDark']);
for (const [project, theme] of projects) {
  const added = materialTokens(readLock(project), theme);
  const palettes = Object.fromEntries(Object.entries({ ...theme.PALETTES }).filter(([name]) => !added.has(name)).filter(([name]) => project !== 'examples/soulkeeper' || !ADDED.has(name)));
  const ramps = Object.fromEntries(Object.entries(theme.RAMPS).map(([name, ramp]) => [name, { lit: ramp.lit, base: ramp.base, dark: ramp.dark }]));
  assert.equal(sha256(canonicalJson({ PALETTES: palettes, RAMPS: ramps })), BEFORE_THE_LOCK[project as keyof typeof BEFORE_THE_LOCK], `${project}: every color and ramp step of the theme before the lock is still there, string for string`);
}
assert.deepEqual([...ADDED].filter((name) => !(name in sample.PALETTES)), [], 'the added tokens are in the sample lock');

// The command that wrote the locks (init --from-theme) on a theme as it was before them: tokens under the theme's own names, a ramp
// color that is a literal becomes a token named by its ramp and step, and a color that is neither is refused with its line.
{
  const old = `export const PALETTES = {
  ink: '#111111',
  skin: '#b88d6e',
  skinDark: '#6d4c3d',
};

export const RAMPS = {
  skin: { lit: '#ffd0b0', base: PALETTES.skin, dark: PALETTES.skinDark },
};

export const SHADOW = alpha(PALETTES.ink, 0.5);
`;
  const snapshot = {
    palettes: { ink: '#111111', skin: '#b88d6e', skinDark: '#6d4c3d' },
    ramps: { skin: { lit: '#ffd0b0', base: '#b88d6e', dark: '#6d4c3d' } },
    camera: { tilt: 48, heightBoost: 1.2 },
    characterHeight: 80,
  };
  const { lock, added } = lockFromTheme(snapshot, old);
  assert.deepEqual(added, ['skinLit']);
  assert.deepEqual(lock.palette.tokens, { ink: '#111111', skin: '#b88d6e', skinDark: '#6d4c3d', skinLit: '#ffd0b0' });
  assert.deepEqual(lock.palette.ramps, { skin: ['skinDark', 'skin', 'skinLit'] }, 'a ramp is written dark, base, lit');
  assert.deepEqual(lock.light, { direction: 'sw' }, 'a lock written from a theme lights from the default side, the lower left');
  assert.equal(parseStyleLock(formatStyleLock(lock)).ok, true, 'the lock it writes fits the schema');
  assert.equal(formatStyleLock(lock), formatStyleLock(lock), 'and the same text twice');
  assert.throws(() => lockFromTheme(snapshot, `${old}export const STRAY = { a: '#123456' };\n`), /theme\.ts:\d+: #123456/);
  const taken = { ...snapshot, palettes: { ...snapshot.palettes, skinLit: '#ffffff' } };
  assert.throws(() => lockFromTheme(taken, old.replace("skinDark: '#6d4c3d',", "skinDark: '#6d4c3d',\n  skinLit: '#ffffff',")), /already exists/, 'a new token never takes the name of one that exists');
  assert.throws(() => lockFromTheme(snapshot, 'export const PALETTES = tokensOf(lock);\nexport const RAMPS = {};\n'), /already/, 'a theme that reads a lock has nothing to migrate');
}

// Test 7: with a lock the theme is refused raw colors like every other file, and the message points at the lock; without one it is exempt.
{
  const withLock = lintSource('src/theme.ts', "const a = '#ffffff'", { lock: true });
  assert.equal(withLock.length, 1);
  assert.equal(withLock[0].rule, 'color');
  assert.ok(withLock[0].message.includes('style.lock.json'), withLock[0].message);
  assert.equal(lintSource('src/theme.ts', "const a = '#ffffff'").length, 0, 'a theme with no lock keeps its exemption');
  assert.equal(lintSource('src/theme.ts', "const a = '#ffffff'", { lock: false }).length, 0);
  assert.equal(lintSource('src/props/crate.ts', "const a = '#ffffff'")[0].rule, 'color', 'every other file is refused as before');
}

// Test 8: a token deleted from the lock while code still names it makes check fail, with the file and line of each use.
const copy = resolve('projects', `zz-tokens-${process.pid}`);
try {
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve('tests/fixtures/primitives'), copy, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) });
  const run = () => spawnSync('npm', ['run', '--silent', 'check', '--', `projects/zz-tokens-${process.pid}`], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32' });
  const clean = run();
  assert.equal(clean.status, 0, `the copy passes before the token is removed:\n${clean.stdout}${clean.stderr}`);

  const lock = JSON.parse(readFileSync(join(copy, 'style.lock.json'), 'utf8'));
  delete lock.palette.tokens.stoneDark;
  lock.palette.ramps.stone = lock.palette.ramps.stone.filter((token: string) => token !== 'stoneDark');
  writeFileSync(join(copy, 'style.lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  const broken = run();
  assert.equal(broken.status, 1, `check must fail:\n${broken.stdout}${broken.stderr}`);
  const output = `${broken.stdout}${broken.stderr}`;
  const uses = output.split('\n').filter((line) => /src\/theme\.ts\(\d+,\d+\)/.test(line) && line.includes('stoneDark'));
  assert.ok(uses.length >= 1, `check names the file and line of the use of the removed token:\n${output}`);
} finally {
  rmSync(copy, { recursive: true, force: true });
}

console.log('✨ palette tokens checks passed.\n');
