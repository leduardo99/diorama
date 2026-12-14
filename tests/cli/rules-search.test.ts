/**
 * Searching the rules (RULE-03, D-23): at most five rules, scoped by the project's direction, size and outline, each with its
 * statement, tier, enforcing check and a citation, from the prebuilt index; `show` prints one in full and guesses an id; and the
 * index is never half written. The searches run on synthetic rules roots, and the command on the committed rules, whatever
 * their ids and directions: no exact rule is named here, so adding, restating or deleting a rule needs no change to this test.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseJson, parseRule, rulesSearchResultSchema, type Rule } from '@diorama/schema';
import { buildIndexText, loadRules, searchRules, showRule, writeIndex, RulesError } from '../../apps/cli/rules.js';

console.log('🧪 Checking the rules search ...\n');

const ROOT = resolve('.');
const committed = loadRules(ROOT).map(loaded => loaded.rule);
/** An exact rule of a synthetic root (the id prefix is one the rule schema allows; no committed rule is named): found by "colors budget", for the volume direction, with a check and a citation. */
const real: Rule = {
  id: 'TL-02',
  title: 'Keep every cell within the color budget',
  statement: 'Each cell draws with no more distinct colors than the budget, so a few palette colors carry the whole image.',
  why: 'A cell that spends many palette colors turns noisy and stops matching the cells around it.',
  tier: 'A1',
  direction: ['volume'],
  appliesTo: { tags: ['color', 'colors', 'palette', 'budget', 'limit'] },
  check: 'color-budget',
  threshold: 'the budget of the lock, counted per cell',
  fix: 'Redraw the cell with fewer tokens.',
  sources: [{ title: 'A page about palettes', author: 'An Author', url: 'https://example.com/palettes', accessed: '2026-12-11', sourceLicence: 'none-stated' }],
  content: { origin: 'original', licence: 'MIT' },
  status: 'approved',
  approvedBy: 'leduardo99',
};
/** The committed judgment rule a test looks up by id, whatever its id and its direction are. */
const judgment = committed.find(rule => rule.tier === 'J')!;
assert.ok(judgment, 'the repository has at least one judgment rule');
const scratch = mkdtempSync(join(tmpdir(), 'diorama-02-10-rules-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

/** A folder with a rules/ of these rules and its index, the way the repository has them. */
function rulesFolder(name: string, rules: Rule[]): string {
  const root = join(scratch, name);
  mkdirSync(join(root, 'rules'), { recursive: true });
  for (const rule of rules) writeFileSync(join(root, 'rules', `${rule.id}.json`), JSON.stringify(rule, null, 2));
  writeIndex(root, buildIndexText(rules));
  return root;
}

/** A command's output as text: CI forces colors on (picocolors), and a pattern should not depend on them. */
const plain = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '');
const run = (script: string, args: string[]) => {
  const done = spawnSync(process.execPath, ['--import', 'tsx', script, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
  return { status: done.status, stdout: plain(done.stdout), stderr: plain(done.stderr) };
};
const cli = (...args: string[]) => run('apps/cli/cli.ts', args);

// Test 2a: a synthetic index answers a query with the rule, its tier, its check and a citation, first.
const alone = rulesFolder('alone', [real]);
{
  const found = searchRules('colors budget', { direction: 'volume' }, alone);
  assert.equal(found.results[0]?.id, 'TL-02', 'TL-02 is found by "colors budget"');
  assert.deepEqual([found.results[0].tier, found.results[0].check], ['A1', 'color-budget']);
  assert.match(found.results[0].citation.url, /^https:\/\//, 'with a citation');
  assert.equal(rulesSearchResultSchema.safeParse(found).success, true, 'the result fits its schema');
  assert.equal(searchRules('limit', {}, alone).results[0]?.id, 'TL-02', 'a tag finds it too');
  assert.equal(searchRules('TL-02', {}, alone).results[0]?.id, 'TL-02', 'so does its id');
  assert.equal(searchRules('colour budgit', {}, alone).results[0]?.id, 'TL-02', 'a near spelling still finds it (fuzzy matching)');
  assert.deepEqual(searchRules('', {}, alone).results, [], 'an empty query finds nothing');
  assert.deepEqual(searchRules('zzzz-nothing', {}, alone).results, [], 'a query nothing matches finds nothing');
}

// Test 2b: the scope holds the rule out: another direction, a size or an outline mode the rule does not name.
{
  assert.deepEqual(searchRules('colors', { direction: 'painted' }, alone).results, [], 'a project of another direction does not get the rule');
  assert.equal(searchRules('colors', { direction: 'volume' }, alone).results.length, 1, 'a project of its direction does');
  const narrow = rulesFolder('narrow', [{ ...real, appliesTo: { ...real.appliesTo, size: [16, 16], outline: ['single'] } }]);
  assert.equal(searchRules('colors', { direction: 'volume', size: 16, outline: 'single' }, narrow).results.length, 1, 'size and outline inside the rule hold');
  assert.deepEqual(searchRules('colors', { direction: 'volume', size: 32 }, narrow).results, [], 'a size outside its range holds it out');
  assert.deepEqual(searchRules('colors', { direction: 'volume', outline: 'selective' }, narrow).results, [], 'an outline mode it does not name holds it out');
  assert.equal(searchRules('colors', {}, narrow).results.length, 1, 'no scope holds nothing out');
}

// Test 2c: never more than five, best first, equal scores by id; the same index answers the same way every time.
{
  const clones = ['TL-09', 'TL-03', 'TL-07', 'TL-01', 'TL-08', 'TL-05', 'TL-04', 'TL-06'].map(id => ({ ...real, id, check: null, tier: 'J' as const }));
  const many = rulesFolder('many', clones);
  const found = searchRules('colors budget', {}, many);
  assert.equal(found.results.length, 5, 'eight matching rules give five');
  assert.deepEqual(found.results.map(result => result.id), ['TL-01', 'TL-03', 'TL-04', 'TL-05', 'TL-06'], 'identical scores are ordered by id, in code-unit order');
  assert.deepEqual(searchRules('colors budget', {}, many), found, 'the same question gets the same answer');
}

// Test 2d: the index is byte-stable and written whole: no temporary file is left, and rebuilding gives the same bytes.
{
  const root = rulesFolder('stable', [real]);
  const first = readFileSync(join(root, 'rules', 'index.json'), 'utf8');
  writeIndex(root, buildIndexText([real]));
  assert.equal(readFileSync(join(root, 'rules', 'index.json'), 'utf8'), first, 'the same rules give the same bytes');
  assert.deepEqual(readdirSync(join(root, 'rules')).filter(name => name.endsWith('.tmp')), [], 'the temporary file was renamed into place');
  assert.equal(buildIndexText([real]), buildIndexText([real]), 'building twice gives the same text');
  assert.equal(buildIndexText(committed), readFileSync('rules/index.json', 'utf8'), 'the committed index is the one the committed rules build');
}

// Test 2f, D-26: a judgment rule is found, has no check and names the review image that serves it; an exact rule names none.
{
  const found = searchRules(judgment.id, {}, ROOT);
  const result = found.results.find(entry => entry.id === judgment.id);
  assert.ok(result, `${judgment.id} is found by its id`);
  assert.equal(result.tier, 'J');
  assert.equal(result.check, null, 'a judgment rule has no check');
  assert.deepEqual(result.review, judgment.review, 'it names the review images of its file');
  assert.ok(found.results.filter(entry => entry.tier !== 'J').every(entry => entry.review === undefined), 'an exact rule has no review image');
  assert.equal(rulesSearchResultSchema.safeParse(found).success, true, 'the result fits its schema');
  assert.equal(searchRules('colors budget', {}, alone).results[0].review, undefined, 'the exact rule has none');
}

// Test 2e: show and the errors.
{
  const ids = committed.map(rule => rule.id);
  assert.equal(showRule(judgment.id.toLowerCase(), ROOT).id, judgment.id, 'an id is found in any case');
  assert.throws(() => showRule('TL-77', ROOT), (err: unknown) => err instanceof RulesError && /no rule "TL-77"/.test(err.message) && err.message.includes(`The rules: ${ids.join(', ')} (npm run rules`), 'an unknown id lists every rule there is');
  const sibling = rulesFolder('siblings', ['TL-01', 'TL-02', 'TL-03'].map(id => ({ ...real, id })));
  assert.throws(() => showRule('TL-2', sibling), (err: unknown) => err instanceof RulesError && /Did you mean TL-01, TL-02, TL-03\?/.test(err.message), 'a near miss is guessed (every id of the area is within two edits of TL-2)');
  assert.throws(() => searchRules('x', {}, join(scratch, 'missing')), (err: unknown) => err instanceof RulesError && /npm run rules:index/.test(err.message), 'a missing index says how to build it');
  const broken = join(scratch, 'broken');
  mkdirSync(join(broken, 'rules'), { recursive: true });
  writeFileSync(join(broken, 'rules', 'TL-02.json'), JSON.stringify({ ...real, statement: '' }));
  assert.throws(() => loadRules(broken), (err: unknown) => err instanceof RulesError && /TL-02\.json/.test(err.message), 'a rule that fails the schema names its file');
}

// Test 2f: the command line, on the committed rules.
{
  const search = cli('rules', 'search', 'budget', '--project', 'tests/fixtures/primitives', '--json');
  assert.equal(search.status, 0, search.stderr);
  const parsed = parseJson(search.stdout, rulesSearchResultSchema, 'rules search --json');
  assert.ok(parsed.ok, 'the JSON fits its schema');
  if (parsed.ok) {
    assert.deepEqual([parsed.value.scope.direction, parsed.value.scope.size, parsed.value.scope.outline], ['volume', undefined, 'single'], 'the project sets the scope');
    for (const result of parsed.value.results) assert.ok(committed.find(rule => rule.id === result.id)?.direction.includes('volume'), `${result.id} names the volume direction`);
  }
  const text = cli('rules', 'search', judgment.id);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, new RegExp(`${judgment.id}\\s+J\\s+review image: ${judgment.review![0]}`));
  assert.ok(text.stdout.includes(new URL(judgment.sources[0].url).hostname), 'the text carries the citation');
  const show = cli('rules', 'show', judgment.id);
  assert.equal(show.status, 0, show.stderr);
  assert.match(show.stdout, /Why:/);
  assert.match(show.stdout, /Fix:/);
  assert.match(show.stdout, /the page's own licence: /);
  const shown = JSON.parse(cli('rules', 'show', judgment.id, '--json').stdout);
  assert.equal(parseRule(JSON.stringify(shown)).ok, true, 'show --json is the rule file');
  const unknown = cli('rules', 'show', 'TL-77');
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /no rule "TL-77"/);
  assert.equal(cli('rules', 'search').status, 1, 'a search with no words is refused');
  assert.equal(cli('rules', 'search', 'x', '--bogus').status, 1, 'an unknown option is refused');
  assert.equal(cli('rules', 'search', 'x', '--project', 'no-such-project').status, 1, 'an unknown project is refused');
  assert.equal(cli('rules', 'frob').status, 1, 'an unknown action is refused');
}

console.log('✨ rules search tests passed.\n');
