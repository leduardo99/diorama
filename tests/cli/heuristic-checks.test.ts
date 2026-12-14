/**
 * What `check` does with a heuristic (A2) finding, through the command (CHK-03, D-08, D-39): on the volume-bad fixture, whose one prop is
 * pillow-shaded on purpose, LT-02 is printed as a warning and `check` exits 0; `--strict` fails on it. The accepted and promoted cases
 * are the pure functions of apps/cli/checks.ts, proved in tests/engine/heuristics-pillow.test.ts, because the command reads the fixture's
 * own lock and an override needs a lock of its own.
 */

import assert from 'node:assert/strict';
import { cli, run } from './helpers';

console.log('🧪 Checking `check` on an A2 finding (volume-bad, LT-02) ...\n');

const FIXTURE = 'tests/fixtures/volume-bad';

// The export writes the sheet (assets/ is git-ignored) and prints the finding without failing: the sheet is written either way (D-22).
const exported = run(`npm run --silent export -- ${FIXTURE}`);
assert.equal(exported.code, 0, `the export of the bad fixture succeeds: ${exported.stderr}`);
assert.match(exported.stdout, /LT-02 A2 props\/pillow cell 0/, 'the export prints the LT-02 finding');

// `check` warns and exits 0.
const warned = cli(['check', FIXTURE]);
assert.equal(warned.code, 0, `an A2 warning does not fail check:\n${warned.stdout}${warned.stderr}`);
assert.match(warned.stdout, /1 warning\(s\) from the heuristic checks/, 'it is listed as a warning');
assert.match(warned.stdout, /LT-02 A2 props\/pillow cell 0 \(frame 0\) at 48,48: measured edge 0\.\d\d, light -?\d\.\d\d \(radial R2/, 'located, with the measured evidence');
assert.match(warned.stdout, /threshold lightness correlates with distance to the edge above 0\.6/, 'and the limit it was held to');
assert.doesNotMatch(warned.stdout, /finding\(s\) from the checks/, 'a warning is not counted as a failing finding');

// `--json` carries the finding in the report, and ok stays true.
const json = JSON.parse(cli(['check', FIXTURE, '--json']).stdout);
assert.equal(json.checks.ok, true, 'the checks are ok with a warning');
assert.deepEqual(json.checks.findings.map((f: { rule: string; tier: string; sheet: string }) => `${f.rule} ${f.tier} ${f.sheet}`), ['LT-02 A2 props/pillow']);

// `--strict` fails on an A2 warning that has no override with a reason.
const strict = cli(['check', FIXTURE, '--strict']);
assert.equal(strict.code, 1, `--strict fails on an A2 warning without an override:\n${strict.stdout}${strict.stderr}`);
assert.match(strict.stdout, /1 finding\(s\) from the checks/, 'and counts it as a finding');
assert.match(strict.stdout, /LT-02 A2 props\/pillow/);

// The usage says all of this in the words of the rule record.
const usage = cli(['check', '--help']);
assert.match(`${usage.stdout}${usage.stderr}`, /promoted for the project's direction/, 'the usage of check says when an A2 finding fails');

console.log('✨ `check` A2 handling passed.\n');
