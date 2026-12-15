/**
 * What `check` does with a heuristic (A2) finding, through the command (CHK-03, D-08, D-39): on the volume-bad fixture, whose pillow prop is
 * pillow-shaded on purpose, LT-02 is printed as a warning and does not fail `check`; `--strict` fails on it. The fixture's lock also breaks the exact rule LT-05
 * (an emissive token in a ramp), which does fail `check`, so the A2 cases run on a copy whose lock accepts that one finding with the override its hint prints
 * (which proves that override too). The accepted and promoted cases of LT-02 are the pure functions of apps/cli/checks.ts, proved in
 * tests/engine/heuristics-pillow.test.ts. The command with an LT-02 override runs on a second copy; both are removed when the test ends.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, run } from './helpers';

console.log('🧪 Checking `check` on an A2 finding (volume-bad, LT-02) ...\n');

const FIXTURE = 'tests/fixtures/volume-bad';

// The fixture as it is fails `check`: its lock breaks LT-05, an A1 rule, and the LT-02 warning is listed beside it without being counted.
const failing = cli(['check', FIXTURE]);
assert.equal(failing.code, 1, `the exact finding LT-05 fails check:\n${failing.stdout}${failing.stderr}`);
assert.match(failing.stdout, /LT-05 A1 style\.lock\.json cell 0/, 'LT-05 is a finding');
assert.match(failing.stdout, /1 finding\(s\) from the checks/, 'one failing finding, the A1 one');
assert.match(failing.stdout, /1 warning\(s\) from the heuristic checks/, 'and the A2 one is a warning beside it');

const COPY = `projects/zz-lt02-override-${process.pid}`;
const ACCEPTED = `projects/zz-lt05-accepted-${process.pid}`;
try {
  mkdirSync('projects', { recursive: true });
  const lock = JSON.parse(readFileSync(join(FIXTURE, 'style.lock.json'), 'utf8'));
  const LT05 = { target: 'style.lock.json', field: 'rule:LT-05', value: true, reason: 'The fixture keeps a glow in a ramp on purpose: it is the bad case of LT-05.' };
  const copyWith = (dir: string, overrides: unknown[]) => {
    cpSync(FIXTURE, dir, { recursive: true, filter: (from) => !/(^|\/)(assets|\.diorama|review)(\/|$)/.test(from) });
    writeFileSync(join(dir, 'style.lock.json'), JSON.stringify({ ...lock, overrides }, null, 2));
    return dir.split('/')[1];
  };
  const accepted05 = copyWith(ACCEPTED, [LT05]);

  // The export writes the sheet (assets/ is git-ignored) and prints the finding without failing: the sheet is written either way (D-22). It draws without the render
  // cache, because a sheet served from it is not judged again (`check` judges it).
  const exported = run(`npm run --silent export -- ${accepted05} --no-cache`);
  assert.equal(exported.code, 0, `the export of the bad fixture succeeds: ${exported.stderr}`);
  assert.match(exported.stdout, /LT-02 A2 props\/pillow cell 0/, 'the export prints the LT-02 finding');

  // With LT-05 accepted, `check` warns and exits 0.
  const warned = cli(['check', accepted05]);
  assert.equal(warned.code, 0, `an A2 warning does not fail check:\n${warned.stdout}${warned.stderr}`);
  assert.match(warned.stdout, /1 warning\(s\) from the heuristic checks/, 'it is listed as a warning');
  assert.match(warned.stdout, /LT-02 A2 props\/pillow cell 0 \(frame 0\) at 48,48: measured edge 0\.\d\d, light -?\d\.\d\d \(radial R2/, 'located, with the measured evidence');
  assert.match(warned.stdout, /threshold lightness correlates with distance to the edge above 0\.6/, 'and the limit it was held to');
  assert.doesNotMatch(warned.stdout, /finding\(s\) from the checks/, 'a warning is not counted as a failing finding');
  assert.match(warned.stdout, /\[accepted: The fixture keeps a glow in a ramp on purpose/, 'the accepted LT-05 is a declared deviation with its reason');

  // `--json` carries the finding in the report, and ok stays true.
  const json = JSON.parse(cli(['check', accepted05, '--json']).stdout);
  assert.equal(json.checks.ok, true, 'the checks are ok with a warning');
  assert.deepEqual(json.checks.findings.map((f: { rule: string; tier: string; sheet: string }) => `${f.rule} ${f.tier} ${f.sheet}`), ['LT-02 A2 props/pillow']);
  assert.deepEqual(json.checks.deviations.map((f: { rule: string }) => f.rule), ['LT-05']);

  // `--strict` fails on an A2 warning that has no override with a reason.
  const strict = cli(['check', accepted05, '--strict']);
  assert.equal(strict.code, 1, `--strict fails on an A2 warning without an override:\n${strict.stdout}${strict.stderr}`);
  assert.match(strict.stdout, /1 finding\(s\) from the checks/, 'and counts it as a finding');
  assert.match(strict.stdout, /LT-02 A2 props\/pillow/);

  // An override written as the warning says (the full shape, with its value) accepts the finding: `check --strict` exits 0 and lists a declared deviation.
  // A blank reason accepts nothing, so there is no way around the warning without saying why (T-03-50).
  const name = copyWith(COPY, [LT05]);
  const withOverride = (reason: string) => writeFileSync(join(COPY, 'style.lock.json'), JSON.stringify({ ...lock, overrides: [LT05, { target: 'props/pillow', field: 'rule:LT-02', value: true, reason }] }, null, 2));
  withOverride('The ball is a deliberate stylized gem.');
  assert.equal(run(`npm run --silent export -- ${name} --no-cache`).code, 0, 'the copy exports');
  const accepted = cli(['check', name, '--strict']);
  assert.equal(accepted.code, 0, `--strict passes with an override and a reason:\n${accepted.stdout}${accepted.stderr}`);
  assert.match(accepted.stdout, /2 declared deviation\(s\)/, 'the accepted findings are listed apart');
  assert.match(accepted.stdout, /\[accepted: The ball is a deliberate stylized gem\.\]/, 'with its reason');
  assert.match(accepted.stdout, /no open finding from the checks/, 'and nothing is left open');
  withOverride('   ');
  const blank = cli(['check', name, '--strict']);
  assert.equal(blank.code, 1, `a blank reason accepts nothing:\n${blank.stdout}${blank.stderr}`);
  assert.match(blank.stdout, /LT-02 A2 props\/pillow/, 'the finding stays open');
} finally {
  rmSync(COPY, { recursive: true, force: true });
  rmSync(ACCEPTED, { recursive: true, force: true });
}

// The usage says all of this in the words of the rule record.
const usage = cli(['check', '--help']);
assert.match(`${usage.stdout}${usage.stderr}`, /promoted for the project's direction/, 'the usage of check says when an A2 finding fails');
assert.match(`${usage.stdout}${usage.stderr}`, /"field": "rule:<ID>", "value": true, "reason"/, 'and the override shape that a lock accepts');

console.log('✨ `check` A2 handling passed.\n');
