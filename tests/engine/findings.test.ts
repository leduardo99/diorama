/**
 * What a check finds (CHK-01, D-24, D-06): a finding is one located record, a measure is printed to 4 decimals in text and whole in
 * JSON, and a finding is accepted only by a lock override that carries a reason. The core type and the schema fit each other both ways, here at compile time.
 */

import assert from 'node:assert/strict';
import type { Finding } from '@diorama/core/checks';
import { findingsReportSchema, parseJson, findingSchema, type FindingData, validateFindingsReport } from '@diorama/schema';
import { formatFinding, matchOverrides } from '../../apps/cli/checks.js';

console.log('🧪 Checking the findings ...\n');

// The type of core and the schema of @diorama/schema are one shape: assignable both ways (a mismatch fails `tsc -p .`).
const coreToSchema = (finding: Finding): FindingData => finding;
const schemaToCore = (finding: FindingData): Finding => finding;
void coreToSchema;
void schemaToCore;

const finding: Finding = { rule: 'PX-02', tier: 'A1', sheet: 'props/crate', cell: 0, frame: 0, x: 3, y: 4, measured: 5, threshold: 4, hint: 'redraw it with fewer tokens' };

// Test 1a: a finding with every field validates; one without `rule`, with a fractional position or with an unknown field fails at its path.
{
  assert.equal(findingSchema.safeParse(finding).success, true, 'a located finding validates');
  assert.equal(findingSchema.safeParse({ ...finding, override: { reason: 'drawn by hand' } }).success, true, 'a deviation carries its reason');
  const missing: Record<string, unknown> = { ...finding };
  delete missing['rule'];
  const noRule = findingSchema.safeParse(missing);
  assert.equal(noRule.success, false);
  assert.deepEqual(noRule.error?.issues[0].path, ['rule'], 'the missing field is named');
  const half = findingSchema.safeParse({ ...finding, x: 1.5 });
  assert.equal(half.success, false, 'x is a whole number');
  assert.deepEqual(half.error?.issues[0].path, ['x']);
  for (const key of ['y', 'cell', 'frame'] as const) assert.equal(findingSchema.safeParse({ ...finding, [key]: 2.5 }).success, false, `${key} is a whole number`);
  assert.equal(findingSchema.safeParse({ ...finding, x: -1 }).success, false, 'a position is not negative');
  assert.equal(findingSchema.safeParse({ ...finding, rule: 'px-02' }).success, false, 'a rule id is uppercase');
  assert.equal(findingSchema.safeParse({ ...finding, extra: 1 }).success, false, 'an unknown field is refused');
  assert.equal(findingSchema.safeParse({ ...finding, override: { reason: '' } }).success, false, 'a deviation has a reason');
  assert.equal(findingSchema.safeParse({ ...finding, measured: Number.NaN }).success, false, 'a measure is a finite number');
}

// Test 1b: a report keeps open findings and deviations apart, and says which field is wrong when they are mixed.
{
  const deviation = { ...finding, override: { reason: 'drawn by hand' } };
  assert.equal(validateFindingsReport({ version: 1, project: 'p', findings: [finding], deviations: [deviation] }).ok, true);
  const mixed = validateFindingsReport({ version: 1, project: 'p', findings: [deviation], deviations: [finding] });
  assert.equal(mixed.ok, false);
  assert.deepEqual(mixed.ok ? [] : mixed.issues.map(issue => issue.path.join('.')), ['findings.0.override', 'deviations.0.override'], 'an open finding has no override and a deviation has one');
  assert.equal(parseJson('{"version":1,"project":"p","findings":[],"deviations":[]}', findingsReportSchema, 'report').ok, true, 'a report with nothing found is valid');
}

// Test 1f, CHK-01 precision: positions are whole numbers; a measure is printed to 4 decimals in text and whole in JSON.
{
  const fine: Finding = { ...finding, measured: 0.123456789, threshold: 0.1 };
  assert.match(formatFinding(fine), /measured 0\.1235, threshold 0\.1\./, 'text rounds to 4 decimals');
  assert.match(JSON.stringify(fine), /"measured":0\.123456789/, 'JSON keeps the whole value');
  assert.match(formatFinding({ ...finding, measured: 7, threshold: 4 }), /measured 7, threshold 4\./, 'a whole number has no decimals');
  assert.equal(findingSchema.safeParse(fine).success, true, 'a measure may be a fraction');
  assert.match(formatFinding(finding), /props\/crate cell 0 \(frame 0\) at 3,4/, 'the line says where');
}

// Test 2, D-06: only an override of `rule:<ID>`, for this sheet and with a reason, accepts a finding; every other override accepts nothing.
{
  const lockWith = (...overrides: Array<Record<string, unknown>>) => ({ overrides });
  const reason = 'the crate is a hand-colored cover';
  const accepted = matchOverrides([finding], lockWith({ target: 'props/crate', field: 'rule:PX-02', value: true, reason }));
  assert.equal(accepted.open.length, 0, 'an override with a reason accepts the finding');
  assert.deepEqual(accepted.deviations[0].override, { reason }, 'it is listed as a deviation with the reason');
  assert.equal(finding.override, undefined, 'the finding itself is not changed');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/*', field: 'rule:PX-02', value: true, reason })).deviations.length, 1, 'a glob names the sheet');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/crate', field: 'rule:PX-02', value: true, reason: '   ' })).open.length, 1, 'a blank reason accepts nothing: there is no deviation without a reason');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/crate', field: 'outline', value: false, reason })).open.length, 1, 'an override of the outline changes the drawing and exempts no rule');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/barrel', field: 'rule:PX-02', value: true, reason })).open.length, 1, 'an override for another sheet accepts nothing');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/crate', field: 'rule:PX-03', value: true, reason })).open.length, 1, 'an override for another rule accepts nothing');
  assert.equal(matchOverrides([finding], null).open.length, 1, 'no lock, no override');
  assert.equal(matchOverrides([finding], { overrides: 'x' }).open.length, 1, 'a lock whose overrides are not a list is left to the schema');
}

console.log('✨ findings tests passed.\n');
