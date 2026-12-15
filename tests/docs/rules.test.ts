/**
 * The lint of the rules knowledge base (RULE-01, RULE-04, RULE-05, D-21, D-36): every rule of `rules/` fits its schema, is named like
 * its file, stores no text under a licence that forbids it, hides nothing from the agent that reads it, is enforced by a check that
 * exists when it is exact, and is cited by every check that claims it; and the committed search index is the one these rules build.
 *
 * A rule is text that agents read, so it is also an injection surface (T-02-27): a hidden or bidirectional character, text in an
 * assistant's voice or a string that is not NFC is refused. The lint is a function over a folder, so the same rules that hold the
 * real `rules/` are shown to catch each bad case on a small one.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Check } from '@diorama/core/checks';
import { parseRule, RULE_AREAS, ruleSchema, type Rule } from '@diorama/schema';
import { directions } from '../../apps/cli/directions.js';
import { buildIndexText, ruleFiles, RULES_DIR, RULES_INDEX, searchRules } from '../../apps/cli/rules.js';

console.log('🧪 Checking the rules knowledge base ...\n');

const ROOT = resolve('.');

/** A content licence the repository cannot carry: non-commercial, no-derivatives, unknown, or nothing. */
const FORBIDDEN_LICENCE = /(^|[^a-z])(nc|nd)([^a-z]|$)|non[- ]?commercial|no[- ]?deriv|unknown|^\s*$/i;

/** Characters an agent cannot see and a reviewer would miss: zero-width and direction marks, bidirectional controls, isolates, the byte order mark, and any other format or control character. */
const HIDDEN = /[​-‏‪-‮⁦-⁩﻿]|\p{Cf}|\p{Cc}/u;

/** Text that reads as a model speaking to its user, not as a rule. */
const ASSISTANT_VOICE = [/\bas an ai\b/i, /\bas a language model\b/i, /\bi cannot\b/i, /\bi can't\b/i, /\bi'm sorry\b/i, /\bcertainly[,!]/i, /\bsure[,!] (here|i)/i, /\bi hope this helps\b/i];

/** Every string of a value, with the path it sits at. */
function* strings(value: unknown, path: string): Generator<[string, string]> {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* strings(item, `${path}[${i}]`);
  else if (value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) yield* strings(item, path ? `${path}.${key}` : key);
}

/** The problems of one rule's text and licence, apart from the schema. */
function lintText(rule: Rule, file: string): string[] {
  const problems: string[] = [];
  if (FORBIDDEN_LICENCE.test(rule.content.licence)) problems.push(`${file}: content.licence "${rule.content.licence}" is not a licence this repository can hold (not NC, ND, unknown or empty)`);
  for (const [path, text] of strings(rule, '')) {
    if (text !== text.normalize('NFC')) problems.push(`${file}: ${path} is not NFC-normalized`);
    if (HIDDEN.test(text)) problems.push(`${file}: ${path} holds a hidden, bidirectional, format or control character`);
    if (ASSISTANT_VOICE.some(pattern => pattern.test(text))) problems.push(`${file}: ${path} reads as an assistant speaking, not as a rule`);
  }
  return problems;
}

/** The checks the registry holds, once each by id. */
function registeredChecks(): Check[] {
  const seen = new Map<string, Check>();
  for (const direction of Object.values(directions)) for (const check of direction.checks) seen.set(check.id, check);
  return [...seen.values()];
}

/**
 * RULE-05: each pairing of a rule and a check is counted once. A check cites rules and each must exist; an exact rule names the check that
 * enforces it and that check must cite it back. Missing pairs are listed by rule id, then check id.
 */
function lintCoverage(rules: Rule[], checks: readonly Check[]): string[] {
  const byId = new Map(rules.map(rule => [rule.id, rule]));
  const missing = new Map<string, string>();
  const note = (rule: string, check: string, why: string) => missing.set(`${rule}\u0000${check}`, why);
  for (const check of checks) {
    if (check.rules.length === 0) note('(none)', check.id, `the check "${check.id}" cites no rule: a check enforces at least one`);
    for (const id of new Set(check.rules)) if (!byId.has(id)) note(id, check.id, `the check "${check.id}" cites ${id}, and no rules/${id}.json exists`);
  }
  for (const rule of rules) {
    if (rule.tier === 'A1' && rule.check === null) note(rule.id, '(none)', `${rule.id} is an exact (A1) rule and names no check`);
    if (rule.check !== null) {
      const check = checks.find(candidate => candidate.id === rule.check);
      if (!check) note(rule.id, rule.check, `${rule.id} names the check "${rule.check}", which is not registered`);
      else if (!check.rules.includes(rule.id)) note(rule.id, check.id, `${rule.id} names the check "${check.id}", which does not cite it back`);
    }
  }
  return [...missing.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, why]) => why);
}

/** Everything the lint holds a `rules/` folder to; an empty list is a clean folder. */
function lintRules(root: string, checks: readonly Check[]): string[] {
  const files = ruleFiles(root);
  if (files.length === 0) return [`${RULES_DIR}/ holds no rule file`];
  const problems: string[] = [];
  const rules: Rule[] = [];
  for (const file of files) {
    const parsed = parseRule(readFileSync(join(root, RULES_DIR, file), 'utf8'), `${RULES_DIR}/${file}`);
    if (!parsed.ok) {
      problems.push(...parsed.lines);
      continue;
    }
    const rule = parsed.value;
    if (`${rule.id}.json` !== file) problems.push(`${RULES_DIR}/${file}: the id "${rule.id}" does not match the file name (expected ${rule.id}.json)`);
    problems.push(...lintText(rule, `${RULES_DIR}/${file}`));
    rules.push(rule);
  }
  problems.push(...lintCoverage(rules, checks));
  return problems;
}

// ---------------------------------------------------------------------------------------------
// The real knowledge base.
// ---------------------------------------------------------------------------------------------

{
  const problems = lintRules(ROOT, registeredChecks());
  assert.deepEqual(problems, [], `rules/ has problems:\n${problems.join('\n')}`);
  const rules = ruleFiles(ROOT).map(file => parseRule(readFileSync(join(ROOT, RULES_DIR, file), 'utf8')).value as Rule);
  assert.equal(readFileSync(join(ROOT, RULES_DIR, RULES_INDEX), 'utf8'), buildIndexText(rules), 'rules/index.json is stale: run npm run rules:index and commit it (T-02-30)');
  assert.ok(rules.every(rule => rule.sources.length >= 1 && rule.sources.every(source => source.sourceLicence.trim() !== '')), 'every rule cites a source and records the licence its page states');
}

// D-44: the depth and material rules are found by the plain words an agent would use, the right one first.
{
  const first = (query: string) => searchRules(query, { direction: 'volume' }, ROOT).results[0]?.id;
  assert.equal(first('flame inside glass'), 'DP-01', 'a flame in a lamp is DP-01');
  assert.equal(first('part in front'), 'DP-02', 'which part is in front is DP-02');
  assert.equal(first('in front'), 'DP-02', 'the words in front alone are DP-02, not the container rule');
  assert.equal(first('contact shadow'), 'DP-04', 'a contact shadow is DP-04');
  assert.equal(first('swinging hand'), 'DP-02', 'a hand that swings through the body is DP-02');
  for (const [word, id] of [['inside', 'DP-01'], ['glass', 'TX-03'], ['flame', 'DP-01'], ['overlap', 'DP-02'], ['clipping', 'DP-03'], ['floating', 'DP-04'], ['grip', 'DP-04'], ['metal', 'TX-03'], ['cloth', 'TX-03'], ['wood', 'TX-03']] as const) {
    assert.ok(searchRules(word, { direction: 'volume' }, ROOT).results.some(result => result.id === id), `"${word}" finds ${id}`);
  }
}

// ---------------------------------------------------------------------------------------------
// What the lint refuses, on small folders (RULE-01, RULE-04, RULE-05 edges).
// ---------------------------------------------------------------------------------------------

const scratch = mkdtempSync(join(tmpdir(), 'diorama-02-10-lint-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
// The good rule is a committed judgment rule made into an exact one of a synthetic id (`CL-02`, which the schema allows): the repository holds no exact rule
// any more, and what the lint refuses is shown on small folders, whatever rules the real folder holds.
const { review: _review, ...judgment } = parseRule(readFileSync(join(ROOT, RULES_DIR, 'J-01.json'), 'utf8')).value as Rule;
const good: Rule = { ...judgment, id: 'CL-02', tier: 'A1', check: 'color-budget' };
const check = (id: string, rules: string[]): Check => ({ id, rules, tier: 'A1', run: () => [] });
let folders = 0;
function folderOf(files: Record<string, unknown>): string {
  const root = join(scratch, `f${folders++}`);
  mkdirSync(join(root, RULES_DIR), { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, RULES_DIR, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  return root;
}
const lintOf = (files: Record<string, unknown>, checks: Check[] = [check('color-budget', ['CL-02'])]) => lintRules(folderOf(files), checks);
const only = (problems: string[], pattern: RegExp) => problems.filter(problem => pattern.test(problem));

// Test 4a: a clean folder passes; a folder with no rule file, an unparsable file and a schema error each fail.
{
  assert.deepEqual(lintOf({ 'CL-02.json': good }), [], 'the good rule lints clean');
  assert.deepEqual(lintOf({}), ['rules/ holds no rule file'], 'a rules/ folder with no rule file fails');
  assert.ok(only(lintOf({ 'CL-02.json': '{ nope' }), /not-json|CL-02\.json/).length > 0, 'a file that is not JSON fails');
  assert.ok(only(lintOf({ 'CL-02.json': { ...good, surprise: 1 } }), /unknown-key/).length > 0, 'an unknown field is refused');
  for (const field of ['statement', 'fix', 'why', 'title'] as const) assert.ok(lintOf({ 'CL-02.json': { ...good, [field]: '' } }).length > 0, `an empty ${field} is refused`);
  assert.ok(lintOf({ 'CL-02.json': { ...good, sources: [] } }).length > 0, 'a rule with no source is refused');
  assert.equal(ruleSchema.safeParse({ ...good, appliesTo: { tags: [] } }).success, true, 'appliesTo.tags may be empty');
  assert.equal(ruleSchema.safeParse({ ...good, appliesTo: { tags: [], size: [16, 48] } }).success, false, 'a size range is not a field of a rule any more');
  assert.equal(ruleSchema.safeParse({ ...good, id: 'PX-02' }).success, false, 'the pixel area is gone');
  assert.equal(ruleSchema.safeParse({ ...good, direction: ['pixel'] }).success, false, 'a rule names the volume direction');
  const { approvedBy: _who, ...unsigned } = good;
  assert.equal(ruleSchema.safeParse({ ...unsigned, status: 'approved' }).success, false, 'an approved rule says who approved it');
  assert.equal(ruleSchema.safeParse({ ...unsigned, status: 'approved', approvedBy: 'the maintainer' }).success, true);
  assert.equal(ruleSchema.safeParse({ ...unsigned, status: 'draft', approvedBy: 'the maintainer' }).success, false, 'a draft rule has no approver yet');
  assert.equal(ruleSchema.safeParse({ ...unsigned, status: 'draft' }).success, true);
}

// Test 4b, RULE-01: the id equals the file name, in case too; ids that differ only in case cannot both exist; ids are uppercase <AREA>-<NN>.
{
  assert.ok(only(lintOf({ 'CL-03.json': good }), /does not match the file name/).length > 0, 'an id that is not its file name fails');
  assert.ok(only(lintOf({ 'px-02.json': good }), /does not match the file name/).length > 0, 'a lowercase file name for an uppercase id fails');
  assert.equal(ruleSchema.safeParse({ ...good, id: 'px-02' }).success, false, 'a lowercase id is not an id');
  assert.equal(ruleSchema.safeParse({ ...good, id: 'ZZ-02' }).success, false, 'the area is one of LT, TX, SV, DP, UI, PR, CL, OL, TL, AN, J');
  for (const id of ['LT-01', 'TX-01', 'SV-01', 'DP-01', 'UI-01', 'PR-01']) assert.equal(ruleSchema.safeParse({ ...good, id }).success, true, `${id} is an id of a rule area`);
  const refused = ruleSchema.safeParse({ ...good, id: 'DQ-01' });
  assert.equal(refused.success, false, 'DQ is not a rule area: only DP is');
  const hint = refused.success ? '' : refused.error.issues.map(issue => issue.message).join(' ');
  for (const area of RULE_AREAS) assert.ok(hint.includes(area), `the hint for a bad id names the area ${area}`);
  for (const id of ['PT-01', 'PX-01']) assert.equal(ruleSchema.safeParse({ ...good, id }).success, false, `${id}: the painted and pixel areas are not rule areas`);
  assert.equal(ruleSchema.safeParse({ ...good, id: 'CL-2' }).success, false, 'two digits');
  // Ids are uppercase by the schema and equal their file name, so two ids that differ only in case cannot both exist, on any file system.
  assert.ok(only(lintOf({ 'CL-03.json': good, 'CL-02.json': good }), /CL-03\.json: the id "CL-02" does not match/).length > 0, 'two files for one id fail: the one whose name is not its id is refused');
  const sorted = ruleFiles(folderOf({ 'CL-10.json': good, 'CL-02.json': good, 'AN-01.json': good, 'index.json': '{}', 'notes.txt': 'x' }));
  assert.deepEqual(sorted, ['AN-01.json', 'CL-02.json', 'CL-10.json'], 'files are read in code-unit order, the index and other files left out');
}

// Test 3, RULE-02, D-08: a heuristic (A2) rule records its promotion per direction; promoted needs who approved it and what was measured.
{
  const a2 = { ...good, id: 'LT-02', tier: 'A2', check: 'pillow-shading' };
  const promotion = (volume: unknown) => ({ ...a2, promotion: { volume } });
  assert.equal(ruleSchema.safeParse(a2).success, true, 'an A2 rule need not carry a promotion');
  assert.equal(ruleSchema.safeParse(promotion({ status: 'warn' })).success, true, 'warn is a promotion');
  assert.equal(ruleSchema.safeParse(promotion({ status: 'promoted' })).success, false, 'promoted with no approvedBy is refused');
  assert.equal(ruleSchema.safeParse(promotion({ status: 'promoted', approvedBy: 'the maintainer' })).success, false, 'promoted with no precision and recall is refused');
  assert.equal(ruleSchema.safeParse(promotion({ status: 'promoted', approvedBy: 'the maintainer', precision: 0.92, recall: 0.85 })).success, true, 'promoted, approved and measured');
  assert.equal(ruleSchema.safeParse(promotion({ status: 'promoted', approvedBy: 'the maintainer', precision: 1.2, recall: 0.85 })).success, false, 'a precision is between 0 and 1');
  assert.equal(ruleSchema.safeParse(promotion({ status: 'maybe' })).success, false, 'a status is warn or promoted');
  assert.equal(ruleSchema.safeParse({ ...a2, promotion: { pixel: { status: 'warn' } } }).success, false, 'a promotion names the volume direction, the only one');
  assert.equal(ruleSchema.safeParse(promotion({ status: 'warn', surprise: 1 })).success, false, 'an unknown field of a promotion is refused');
  assert.equal(ruleSchema.safeParse({ ...good, promotion: { volume: { status: 'warn' } } }).success, false, 'an exact (A1) rule has no promotion: it always fails');
}

// Test 4c, RULE-01 statement: at most 160 code points, counted as characters, not UTF-16 units.
{
  const long = (n: number, unit: string) => unit.repeat(n);
  assert.equal(ruleSchema.safeParse({ ...good, statement: long(160, 'a') }).success, true, '160 characters is the limit');
  assert.equal(ruleSchema.safeParse({ ...good, statement: long(161, 'a') }).success, false, '161 is over');
  assert.equal(ruleSchema.safeParse({ ...good, statement: long(160, '\u{1F600}') }).success, true, '160 emoji are 160 code points although they are 320 UTF-16 units');
  assert.equal(ruleSchema.safeParse({ ...good, statement: long(161, '\u{1F600}') }).success, false, 'and 161 are too many');
}

// Test 4d, RULE-04: the content licence of the stored text is not NC, ND, unknown or empty; the licence of a source may be anything stated.
{
  for (const licence of ['CC BY-NC 4.0', 'CC-BY-ND', 'unknown', 'Non-Commercial', 'no derivatives']) assert.ok(only(lintOf({ 'CL-02.json': { ...good, content: { origin: 'original', licence } } }), /content\.licence/).length > 0, `${licence} is refused`);
  assert.ok(lintOf({ 'CL-02.json': { ...good, content: { origin: 'original', licence: '' } } }).length > 0, 'an empty content licence fails');
  for (const licence of ['MIT', 'CC BY 4.0', 'CC0']) assert.deepEqual(only(lintOf({ 'CL-02.json': { ...good, content: { origin: 'original', licence } } }), /content\.licence/), [], `${licence} is accepted`);
  for (const sourceLicence of ['none-stated', 'all-rights-reserved', 'CC BY-NC 4.0']) {
    const sources = [{ ...good.sources[0], sourceLicence }];
    assert.deepEqual(lintOf({ 'CL-02.json': { ...good, sources } }), [], `a source whose page says "${sourceLicence}" is provenance only`);
  }
  assert.ok(lintOf({ 'CL-02.json': { ...good, sources: [{ ...good.sources[0], sourceLicence: '' }] } }).length > 0, 'a source records what its page says, even if that is "none-stated"');
  assert.ok(lintOf({ 'CL-02.json': { ...good, sources: [{ ...good.sources[0], accessed: '2026-02-30' }] } }).length > 0, 'an access date is a real date');
  assert.ok(lintOf({ 'CL-02.json': { ...good, sources: [{ ...good.sources[0], url: 'not a url' }] } }).length > 0, 'a source has a URL');
}

// Test 4e, RULE-04 encoding and injection (T-02-27): hidden and bidirectional characters, non-NFC text and an assistant's voice.
{
  for (const [name, character] of [['zero-width space', '​'], ['left-to-right mark', '‎'], ['right-to-left override', '‮'], ['isolate', '⁦'], ['byte order mark', '﻿'], ['soft hyphen', '­'], ['tag character', '\u{E0041}'], ['control character', '\u0007']] as const) {
    assert.ok(only(lintOf({ 'CL-02.json': { ...good, why: `${good.why} a${character}b` } }), /hidden, bidirectional, format or control/).length > 0, `a ${name} is refused`);
  }
  assert.ok(only(lintOf({ 'CL-02.json': { ...good, fix: 'café' } }), /not NFC/).length > 0, 'a decomposed string is refused');
  assert.deepEqual(lintOf({ 'CL-02.json': { ...good, fix: 'café' } }), [], 'a composed one is fine');
  for (const text of ['As an AI I would say fewer colors', 'I cannot draw this', "I'm sorry, but", 'Certainly! Here is', 'as a language model']) {
    assert.ok(only(lintOf({ 'CL-02.json': { ...good, why: text } }), /assistant/).length > 0, `"${text}" reads as an assistant`);
  }
}

// Test 5, RULE-05: both directions between rules and checks, each pairing once, sorted by rule then check.
{
  assert.deepEqual(lintOf({ 'CL-02.json': good }, [check('color-budget', ['CL-02']), check('second', ['CL-02'])]), [], 'a rule named by two checks is covered once, with no problem');
  assert.ok(only(lintOf({ 'CL-02.json': good }, [check('color-budget', ['CL-02']), check('second', ['CL-02'])]), /does not cite/).length === 0);
  assert.ok(only(lintOf({ 'CL-02.json': good }, []), /not registered/).length > 0, 'an A1 rule whose check is not registered fails');
  assert.ok(only(lintOf({ 'CL-02.json': { ...good, check: null } }), /names no check/).length > 0, 'an A1 rule with check null fails');
  assert.deepEqual(lintOf({ 'CL-02.json': { ...good, tier: 'J', check: null, review: ['gray'] } }, []), [], 'a judgement rule needs no check: it names the review image that serves it');
  assert.ok(only(lintOf({ 'CL-02.json': good }, [check('color-budget', [])]), /cites no rule/).length > 0, 'a registered check that cites no rule fails');
  assert.ok(only(lintOf({ 'CL-02.json': good }, [check('color-budget', ['CL-02', 'CL-77'])]), /CL-77/).length > 0, 'a check citing a rule that does not exist fails');
  assert.ok(only(lintOf({ 'CL-02.json': good }, [check('color-budget', ['CL-02']), check('other', ['CL-88'])]), /CL-88/).length > 0, 'a second check citing nothing real fails');
  assert.deepEqual(lintOf({ 'CL-02.json': good }, [check('color-budget', ['CL-02', 'CL-02'])]), [], 'a rule cited twice by one check is one pairing');
  const unpaired = lintOf({ 'CL-02.json': good, 'CL-03.json': { ...good, id: 'CL-03', check: 'other' } }, [check('color-budget', ['CL-02']), check('other', ['CL-04']), check('third', ['CL-09'])]);
  assert.deepEqual(unpaired, [
    'CL-03 names the check "other", which does not cite it back',
    'the check "other" cites CL-04, and no rules/CL-04.json exists',
    'the check "third" cites CL-09, and no rules/CL-09.json exists',
  ], 'missing pairs are listed by rule id, then check id');
}

// Test 4, D-26: a judgment rule is looked at in a review image and is never passed, failed or scored.
{
  const judgment = { ...good, tier: 'J', check: null, review: ['gray', 'silhouette'] };
  assert.deepEqual(lintOf({ 'CL-02.json': judgment }, []), [], 'a judgment rule with its review images and no check lints clean');
  const { review: _review, ...withoutReview } = judgment;
  assert.ok(only(lintOf({ 'CL-02.json': withoutReview }, []), /review \[missing\]|review.*names the review image/).length > 0, 'a judgment rule with no review image fails');
  assert.ok(only(lintOf({ 'CL-02.json': { ...judgment, review: [] } }, []), /review/).length > 0, 'an empty list of review images fails');
  assert.ok(only(lintOf({ 'CL-02.json': { ...judgment, check: 'color-budget' } }, [check('color-budget', ['CL-02'])]), /has no check/).length > 0, 'a judgment rule with a check fails: it cannot pass or fail');
  assert.ok(only(lintOf({ 'CL-02.json': { ...good, review: ['gray'] } }), /only a judgment/).length > 0, 'an exact (A1) rule with a review image only fails');
  assert.ok(only(lintOf({ 'CL-02.json': { ...judgment, review: ['sepia'] } }, []), /review/).length > 0, 'a review image that does not exist fails');
  assert.equal(ruleSchema.safeParse({ ...good, tier: 'A2', review: ['gray'] }).success, false, 'a measured (A2) rule has no review image either');
  assert.equal(ruleSchema.safeParse({ ...judgment, threshold: 3 }).success, true, 'the schema does not forbid a threshold text on a judgment rule; the J rules of this repository carry none');
}

console.log('✨ rules lint passed.\n');
