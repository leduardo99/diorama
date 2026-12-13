/**
 * The rules knowledge base on disk (RULE-01, RULE-03, D-23): `rules/<ID>.json`, one rule per file (`ruleSchema`), and
 * `rules/index.json`, the prebuilt search index over them. This file reads the rules, builds and reads the index, and answers
 * the two questions of `npm run rules`: which rules apply to this (`searchRules`) and what is this rule (`showRule`).
 *
 * The builder (scripts/build-rules-index.ts) and the search read the index with one set of options, `rulesIndexOptions`, because
 * MiniSearch can load a serialized index only with the options that built it. Rule files are read in code-unit order of their
 * names, so an index rebuilt from the same files is the same bytes; the lint (tests/docs/rules.test.ts) compares it with a fresh build.
 */

import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import MiniSearch, { type Options, type SearchResult } from 'minisearch';
import { parseRule, type Rule, type RulesSearchResult } from '@diorama/schema';
import { byCodeUnit } from './hashing.js';

/** The folder of rule files and the index inside it, from the repository root. */
export const RULES_DIR = 'rules';
export const RULES_INDEX = 'index.json';

/** The most rules a search returns. */
export const MAX_RESULTS = 5;

/** A rule problem the command prints as is: the message may span lines. */
export class RulesError extends Error {}

/** What the search is held to: a rule applies when it names the direction, its size range holds the size and its outline modes hold the mode. Unset means any. */
export type RulesScope = RulesSearchResult['scope'];

/** A rule with the file it was read from. */
export interface LoadedRule {
  file: string;
  rule: Rule;
}

/** The names of the rule files of a folder, in code-unit order: every `.json` but the index. */
export function ruleFiles(root: string): string[] {
  const dir = join(root, RULES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(name => name.endsWith('.json') && name !== RULES_INDEX)
    .sort(byCodeUnit);
}

/** Reads every rule of `rules/`, checked against the schema. Throws a `RulesError` listing every problem of every file. */
export function loadRules(root: string): LoadedRule[] {
  const loaded: LoadedRule[] = [];
  const problems: string[] = [];
  for (const file of ruleFiles(root)) {
    const parsed = parseRule(readFileSync(join(root, RULES_DIR, file), 'utf8'), `${RULES_DIR}/${file}`);
    if (parsed.ok) loaded.push({ file, rule: parsed.value });
    else problems.push(...parsed.lines);
  }
  if (problems.length) throw new RulesError(problems.join('\n'));
  return loaded;
}

/** What the index holds of a rule: the searched text, and the stored fields a result is made of. */
interface IndexedRule {
  id: string;
  title: string;
  statement: string;
  tags: string;
  tier: Rule['tier'];
  check: string | null;
  /** The review images of a judgment rule, empty for any other. */
  review: string[];
  direction: Rule['direction'];
  sizeMin: number | null;
  sizeMax: number | null;
  outline: string[] | null;
  /** The first source of the rule: the one a result cites. */
  citation: { title: string; author: string; url: string; accessed: string };
}

/**
 * The options of the index, for the builder and for the search alike: MiniSearch loads a serialized index only with the options
 * that made it. Searched: the id, the title, the statement and the tags; the first two weigh more. Terms match by prefix and
 * within a small edit distance, and every word of a query must be found.
 */
export const rulesIndexOptions: Options<IndexedRule> = {
  idField: 'id',
  fields: ['id', 'title', 'statement', 'tags'],
  storeFields: ['id', 'title', 'statement', 'tier', 'check', 'review', 'direction', 'sizeMin', 'sizeMax', 'outline', 'citation'],
  searchOptions: { boost: { id: 3, title: 2 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' },
};

/** The document the index holds for a rule. */
function documentOf(rule: Rule): IndexedRule {
  const first = rule.sources[0];
  return {
    id: rule.id,
    title: rule.title,
    statement: rule.statement,
    tags: rule.appliesTo.tags.join(' '),
    tier: rule.tier,
    check: rule.check,
    review: rule.review ?? [],
    direction: rule.direction,
    sizeMin: rule.appliesTo.size?.[0] ?? null,
    sizeMax: rule.appliesTo.size?.[1] ?? null,
    outline: rule.appliesTo.outline ?? null,
    citation: { title: first.title, author: first.author, url: first.url, accessed: first.accessed },
  };
}

/** The serialized index of these rules, the exact text of `rules/index.json`. Pure: the same rules give the same bytes. */
export function buildIndexText(rules: readonly Rule[]): string {
  const index = new MiniSearch(rulesIndexOptions);
  index.addAll(rules.map(documentOf));
  return `${JSON.stringify(index)}\n`;
}

/** Writes `rules/index.json` through a temporary file and a rename, so a search reading it never sees half of it. */
export function writeIndex(root: string, text: string): void {
  const file = join(root, RULES_DIR, RULES_INDEX);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text, 'utf8');
  renameSync(temporary, file);
}

/** The rules a question applies to, best first: at most five, each with the check that enforces it and one citation. */
export function searchRules(query: string, scope: RulesScope, root: string): RulesSearchResult {
  const file = join(root, RULES_DIR, RULES_INDEX);
  if (!existsSync(file)) throw new RulesError(`${RULES_DIR}/${RULES_INDEX} is missing: build it with npm run rules:index`);
  const index = MiniSearch.loadJSON<IndexedRule>(readFileSync(file, 'utf8'), rulesIndexOptions);
  const applies = (result: SearchResult): boolean => {
    const direction = result['direction'] as IndexedRule['direction'];
    const sizeMin = result['sizeMin'] as number | null;
    const sizeMax = result['sizeMax'] as number | null;
    const outline = result['outline'] as string[] | null;
    if (scope.direction !== undefined && !direction.includes(scope.direction)) return false;
    if (scope.size !== undefined && sizeMin !== null && sizeMax !== null && (scope.size < sizeMin || scope.size > sizeMax)) return false;
    if (scope.outline !== undefined && outline !== null && !outline.includes(scope.outline)) return false;
    return true;
  };
  const found = index.search(query, { filter: applies });
  // Best score first; equal scores by id in code-unit order, so the same index always answers in the same order.
  found.sort((a, b) => b.score - a.score || byCodeUnit(String(a['id']), String(b['id'])));
  return {
    query,
    scope,
    results: found.slice(0, MAX_RESULTS).map(result => {
      const citation = result['citation'] as IndexedRule['citation'];
      return {
        id: String(result['id']),
        title: String(result['title']),
        statement: String(result['statement']),
        tier: result['tier'] as Rule['tier'],
        check: (result['check'] as string | null) ?? null,
        ...((result['review'] as string[]).length > 0 ? { review: result['review'] as RulesSearchResult['results'][number]['review'] } : {}),
        citation: { title: citation.title, author: citation.author, url: citation.url, accessed: citation.accessed },
        score: result.score,
      };
    }),
  };
}

/** Letters to change, add or remove to turn `a` into `b`. */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** One rule in full, by id (`px-02` finds `PX-02`); an unknown id is a `RulesError` that names the nearest ids and lists them all. */
export function showRule(id: string, root: string): Rule {
  const rules = loadRules(root).map(loaded => loaded.rule);
  const wanted = id.toUpperCase();
  const found = rules.find(rule => rule.id === wanted);
  if (found) return found;
  const ids = rules.map(rule => rule.id);
  const near = ids.filter(known => editDistance(known, wanted) <= 2);
  throw new RulesError(`no rule "${id}".${near.length ? ` Did you mean ${near.join(', ')}?` : ''}\nThe rules: ${ids.join(', ') || 'none'} (npm run rules -- search <words>).`);
}
