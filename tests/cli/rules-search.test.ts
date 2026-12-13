/**
 * Searching the rules (RULE-03, D-23): at most five rules, scoped by the project's direction, size and outline, each with its
 * statement, tier, enforcing check and a citation, from the prebuilt index; `show` prints one in full and guesses an id; the
 * pixel check reports a located finding through `export` (exit 0) and `check` (exit 1), and the index is never half written.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseJson, parseRule, rulesSearchResultSchema, type Rule } from '@diorama/schema';
import { buildIndexText, loadRules, searchRules, showRule, writeIndex, RulesError } from '../../apps/cli/rules.js';

console.log('🧪 Checking the rules search ...\n');

const ROOT = resolve('.');
const real = loadRules(ROOT).find(loaded => loaded.rule.id === 'PX-02')!.rule;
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

// Test 2a: the real index answers a query with the rule, its tier, its check and a citation, first.
{
  const found = searchRules('colors budget', { direction: 'pixel', size: 32 }, ROOT);
  assert.equal(found.results[0]?.id, 'PX-02', 'PX-02 is found by "colors budget"');
  assert.deepEqual([found.results[0].tier, found.results[0].check], ['A1', 'color-budget']);
  assert.match(found.results[0].citation.url, /^https:\/\//, 'with a citation');
  assert.equal(rulesSearchResultSchema.safeParse(found).success, true, 'the result fits its schema');
  assert.equal(searchRules('limit', {}, ROOT).results[0]?.id, 'PX-02', 'a tag finds it too ("palette" is a tag of PX-01 as well, and its title)');
  assert.equal(searchRules('PX-02', {}, ROOT).results[0]?.id, 'PX-02', 'so does its id');
  assert.equal(searchRules('colour budgit', {}, ROOT).results[0]?.id, 'PX-02', 'a near spelling still finds it (fuzzy matching)');
  assert.deepEqual(searchRules('', {}, ROOT).results, [], 'an empty query finds nothing');
  assert.deepEqual(searchRules('zzzz-nothing', {}, ROOT).results, [], 'a query nothing matches finds nothing');
}

// Test 2b: the scope holds the rule out: another direction, a size or an outline mode the rule does not name.
{
  assert.deepEqual(searchRules('colors', { direction: 'painted' }, ROOT).results, [], 'a painted project does not get a pixel rule');
  assert.deepEqual(searchRules('colors', { direction: 'volume' }, ROOT).results, []);
  const narrow = rulesFolder('narrow', [{ ...real, appliesTo: { ...real.appliesTo, size: [16, 16], outline: ['single'] } }]);
  assert.equal(searchRules('colors', { direction: 'pixel', size: 16, outline: 'single' }, narrow).results.length, 1, 'size and outline inside the rule hold');
  assert.deepEqual(searchRules('colors', { direction: 'pixel', size: 32 }, narrow).results, [], 'a size outside its range holds it out');
  assert.deepEqual(searchRules('colors', { direction: 'pixel', outline: 'selective' }, narrow).results, [], 'an outline mode it does not name holds it out');
  assert.equal(searchRules('colors', {}, narrow).results.length, 1, 'no scope holds nothing out');
}

// Test 2c: never more than five, best first, equal scores by id; the same index answers the same way every time.
{
  const clones = ['PX-09', 'PX-03', 'PX-07', 'PX-01', 'PX-08', 'PX-05', 'PX-04', 'PX-06'].map(id => ({ ...real, id, check: null, tier: 'J' as const }));
  const many = rulesFolder('many', clones);
  const found = searchRules('colors budget', {}, many);
  assert.equal(found.results.length, 5, 'eight matching rules give five');
  assert.deepEqual(found.results.map(result => result.id), ['PX-01', 'PX-03', 'PX-04', 'PX-05', 'PX-06'], 'identical scores are ordered by id, in code-unit order');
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
  assert.equal(buildIndexText(loadRules(ROOT).map(loaded => loaded.rule)), readFileSync('rules/index.json', 'utf8'), 'the committed index is the one the committed rules build');
}

// Test 2f, D-26: a judgment rule is found, has no check and names the review image that serves it; an exact rule names none.
{
  const found = searchRules('silhouette', {}, ROOT);
  const judgment = found.results.find(result => result.id === 'J-02');
  assert.ok(judgment, 'J-02 answers a question about silhouettes');
  assert.equal(judgment.tier, 'J');
  assert.equal(judgment.check, null, 'a judgment rule has no check');
  assert.deepEqual(judgment.review, ['silhouette']);
  assert.ok(found.results.filter(result => result.tier !== 'J').every(result => result.review === undefined), 'an exact rule has no review image');
  assert.equal(rulesSearchResultSchema.safeParse(found).success, true, 'the result fits its schema');
  assert.ok(searchRules('colors budget', {}, ROOT).results.every(result => result.review === undefined));
}

// Test 2e: show and the errors.
{
  assert.equal(showRule('px-02', ROOT).id, 'PX-02', 'an id is found in any case');
  assert.throws(() => showRule('AN-77', ROOT), (err: unknown) => err instanceof RulesError && /no rule "AN-77"/.test(err.message) && /The rules: AN-01, AN-02, AN-03, CL-02, CL-04, J-01, J-02, J-03, J-04, J-05, J-06, J-07, OL-01, OL-02, PX-01, PX-02, PX-03, PX-04, PX-05, PX-06, PX-10, TL-01, TL-03, TL-04 \(/.test(err.message), 'an unknown id lists the rules');
  assert.throws(() => showRule('PX-2', ROOT), (err: unknown) => err instanceof RulesError && /Did you mean PX-01, PX-02, PX-03, PX-04, PX-05, PX-06, PX-10\?/.test(err.message), 'a near miss is guessed (every id of the area is within two edits of PX-2)');
  assert.throws(() => searchRules('x', {}, join(scratch, 'missing')), (err: unknown) => err instanceof RulesError && /npm run rules:index/.test(err.message), 'a missing index says how to build it');
  const broken = join(scratch, 'broken');
  mkdirSync(join(broken, 'rules'), { recursive: true });
  writeFileSync(join(broken, 'rules', 'PX-02.json'), JSON.stringify({ ...real, statement: '' }));
  assert.throws(() => loadRules(broken), (err: unknown) => err instanceof RulesError && /PX-02\.json/.test(err.message), 'a rule that fails the schema names its file');
}

// Test 2f: the command line.
{
  const search = cli('rules', 'search', 'budget', '--project', 'tests/fixtures/pixel', '--json');
  assert.equal(search.status, 0, search.stderr);
  const parsed = parseJson(search.stdout, rulesSearchResultSchema, 'rules search --json');
  assert.ok(parsed.ok, 'the JSON fits its schema');
  assert.deepEqual(parsed.ok ? [parsed.value.scope.direction, parsed.value.scope.size, parsed.value.scope.outline, parsed.value.results[0].id] : [], ['pixel', 32, 'selective', 'PX-02'], 'the project sets the scope');
  const volume = cli('rules', 'search', 'colors', '--project', 'tests/fixtures/primitives', '--json');
  assert.equal(volume.status, 0, volume.stderr);
  assert.deepEqual(JSON.parse(volume.stdout).results, [], 'a volume project is not offered a pixel rule');
  const text = cli('rules', 'search', 'colors');
  assert.match(text.stdout, /PX-02\s+A1\s+check: color-budget/);
  assert.match(text.stdout, /slynyrd\.com/, 'the text carries the citation');
  const show = cli('rules', 'show', 'PX-02');
  assert.equal(show.status, 0, show.stderr);
  assert.match(show.stdout, /Why:/);
  assert.match(show.stdout, /Fix:/);
  assert.match(show.stdout, /the page's own licence: none-stated/);
  const shown = JSON.parse(cli('rules', 'show', 'PX-02', '--json').stdout);
  assert.equal(parseRule(JSON.stringify(shown)).ok, true, 'show --json is the rule file');
  const unknown = cli('rules', 'show', 'PX-2');
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Did you mean PX-01, PX-02, PX-03, PX-04/);
  assert.equal(cli('rules', 'search').status, 1, 'a search with no words is refused');
  assert.equal(cli('rules', 'search', 'x', '--bogus').status, 1, 'an unknown option is refused');
  assert.equal(cli('rules', 'search', 'x', '--project', 'no-such-project').status, 1, 'an unknown project is refused');
  assert.equal(cli('rules', 'frob').status, 1, 'an unknown action is refused');
}

// Test 3: the bad fixture exports with exit 0 and prints the finding, and `check` fails on it; the good fixture is clean.
{
  const exported = run('apps/cli/export.ts', ['tests/fixtures/pixel-bad']);
  assert.equal(exported.status, 0, `an export with findings still succeeds: ${exported.stderr}`);
  assert.ok(existsSync(join(ROOT, 'tests/fixtures/pixel-bad/assets/props/over-budget.png')), 'the sheet is written');
  assert.match(exported.stdout, /PX-02 A1 props\/over-budget cell 0 \(frame 0\) at \d+,\d+: measured 5, threshold 4/, 'the export prints the located finding');
  const checked = cli('check', 'tests/fixtures/pixel-bad');
  assert.equal(checked.status, 1, 'check fails on an open A1 finding');
  assert.match(checked.stdout, /PX-02 A1 props\/over-budget/);
  const json = JSON.parse(cli('check', 'tests/fixtures/pixel-bad', '--json').stdout);
  assert.deepEqual([json.ok, json.checks.ok, json.checks.findings.length, json.checks.deviations.length], [false, false, 12, 0], 'PX-02 on the first sheet, one finding on each of the five sprites, one on each of the three tile sheets and one on each of the three motion sheets');
  // A lock override with a reason accepts the finding: `check` exits 0 and lists a declared deviation; without the reason it stays open.
  // The copy keeps the one sheet that breaks PX-02 only: the sprites, tile and motion sheets that break the other rules stay behind, so the one override can accept everything.
  const copy = resolve('projects', `zz-02-10-${process.pid}`);
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve('tests/fixtures/pixel-bad'), copy, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) && !/[\\/]sheets[\\/](sprites|tiles|anim)([\\/]|$)/.test(source) });
  process.on('exit', () => rmSync(copy, { recursive: true, force: true }));
  const lockFile = join(copy, 'style.lock.json');
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  const name = copy.split(/[\\/]/).pop()!;
  lock.overrides = [{ target: 'props/over-budget', field: 'rule:PX-02', value: true, reason: 'a hand-colored cover' }];
  writeFileSync(lockFile, JSON.stringify(lock, null, 2));
  const accepted = cli('check', `projects/${name}`);
  assert.equal(accepted.status, 0, `${accepted.stdout}${accepted.stderr}`);
  assert.match(accepted.stdout, /1 declared deviation\(s\)/);
  assert.match(accepted.stdout, /\[accepted: a hand-colored cover\]/);
  lock.overrides = [{ target: 'props/over-budget', field: 'rule:PX-02', value: true, reason: '  ' }];
  writeFileSync(lockFile, JSON.stringify(lock, null, 2));
  assert.equal(cli('check', `projects/${name}`).status, 1, 'a blank reason accepts nothing');

  const good = cli('check', 'tests/fixtures/pixel');
  assert.equal(good.status, 0, `${good.stdout}${good.stderr}`);
  assert.doesNotMatch(good.stdout, /PX-02/, 'the good fixture has no finding');
}

console.log('✨ rules search tests passed.\n');
