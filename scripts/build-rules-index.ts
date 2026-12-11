/**
 * Builds `rules/index.json`, the search index of the rules knowledge base (RULE-03): `npm run rules:index` after any change to a
 * rule file. The index is generated: tests/docs/rules.test.ts rebuilds it in memory and fails when the committed one differs.
 * Written through a temporary file and a rename, so a search that reads it while it is rebuilt never sees half of it.
 */

import { resolve } from 'node:path';
import { RulesError, buildIndexText, loadRules, writeIndex } from '../apps/cli/rules.js';

const root = resolve(process.cwd());
try {
  const rules = loadRules(root).map(loaded => loaded.rule);
  if (rules.length === 0) throw new RulesError('rules/ has no rule file: an index of nothing is not an index');
  writeIndex(root, buildIndexText(rules));
  console.log(`Indexed ${rules.length} rule${rules.length === 1 ? '' : 's'} into rules/index.json.`);
} catch (err) {
  if (!(err instanceof RulesError)) throw err;
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
