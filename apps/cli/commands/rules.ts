/**
 * `npm run rules -- search <words> [--project <name>] [--json]` and `npm run rules -- show <id> [--json]`: the rules knowledge
 * base (RULE-03, D-23). `search` answers "which rules apply to what I am drawing", at most five, each with its statement, its
 * tier, the check that enforces it and one citation; with `--project` the rules are held to that project's direction, character
 * size and outline mode. `show` prints one rule in full: why it exists, what to change and every source.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pc from 'picocolors';
import { parseStyleLock, rulesSearchResultSchema, type Rule } from '@diorama/schema';
import { directionOf } from '../directions.js';
import { findProject, missingProject } from '../project.js';
import { RulesError, searchRules, showRule, type RulesScope } from '../rules.js';

/** Throws an Error whose message is the whole report (the dispatcher prints it as `Error: ...` and exits 1). */
function refuse(message: string, hint?: string): never {
  throw new Error(hint ? `${message}\n${hint}` : message);
}

/** The scope of a project: its direction, and from its lock the character size and the outline mode (a project with no lock is a volume project, as everywhere). */
function scopeOf(name: string, root: string): RulesScope {
  const ref = findProject(name, root);
  if (!ref) {
    const { message, hint } = missingProject(name, root);
    refuse(message, hint);
  }
  const scope: RulesScope = { direction: directionOf(ref).id };
  const file = join(ref.dir, 'style.lock.json');
  if (existsSync(file)) {
    const lock = parseStyleLock(readFileSync(file, 'utf8'), `${ref.rel}/style.lock.json`);
    if (lock.ok) {
      scope.outline = lock.value.outline.mode;
      if (lock.value.pixel) scope.size = lock.value.pixel.size;
    }
  }
  return scope;
}

/** Prints a rule in full. */
function printRule(rule: Rule): void {
  console.log(`${pc.bold(rule.id)}  ${rule.title}`);
  console.log(`  tier ${rule.tier}, ${rule.check ? `enforced by the check "${rule.check}"` : rule.review ? `looked at in the review image ${rule.review.join(', ')} (npm run review)` : 'no check enforces it'}, for ${rule.direction.join(', ')}, ${rule.status}${rule.approvedBy ? ` (approved by ${rule.approvedBy})` : ''}`);
  console.log(`\n${rule.statement}\n`);
  console.log(`Why: ${rule.why}`);
  if (rule.threshold !== undefined) console.log(`Threshold: ${rule.threshold}`);
  console.log(`Fix: ${rule.fix}`);
  console.log('\nSources:');
  for (const source of rule.sources) console.log(`  ${source.title}, ${source.author}. ${source.url} (read ${source.accessed}; the page's own licence: ${source.sourceLicence})`);
  console.log(`\nThis text is original, under ${rule.content.licence}.`);
}

export async function runRules(positionals: string[], flags: Record<string, string | true>): Promise<void> {
  const [action, ...rest] = positionals;
  const root = resolve(process.cwd());
  try {
    if (action === 'search') {
      const query = rest.join(' ').trim();
      if (!query) refuse('say what to look for: npm run rules -- search <words> [--project <name>] [--json]', 'For example: npm run rules -- search colors --project my-game');
      const project = flags['project'];
      if (project === true) refuse('--project takes the name of a project', 'npm run rules -- search <words> --project <name>');
      const found = searchRules(query, typeof project === 'string' ? scopeOf(project, root) : {}, root);
      if (flags['json']) {
        const checked = rulesSearchResultSchema.safeParse(found);
        if (!checked.success) refuse('the search result does not fit its schema.');
        process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
        return;
      }
      if (found.results.length === 0) {
        console.log(`No rule matches "${query}"${found.scope.direction ? ` for a ${found.scope.direction} project` : ''}. Try fewer or other words.`);
        return;
      }
      for (const result of found.results) {
        console.log(`${pc.bold(result.id)}  ${result.tier}  ${result.check ? `check: ${result.check}` : result.review ? `review image: ${result.review.join(', ')}` : 'no check'}`);
        console.log(`  ${result.statement}`);
        console.log(pc.gray(`  ${result.citation.title}, ${result.citation.author}. ${result.citation.url}`));
      }
      console.log(pc.gray(`\nnpm run rules -- show <id> prints the why, the fix and every source.`));
      return;
    }
    if (action === 'show') {
      const id = rest[0];
      if (!id) refuse('a rule id is required: npm run rules -- show <id>', 'For example: npm run rules -- show PX-02');
      const rule = showRule(id, root);
      if (flags['json']) process.stdout.write(`${JSON.stringify(rule, null, 2)}\n`);
      else printRule(rule);
      return;
    }
    refuse('say what to do with the rules: search or show.', 'npm run rules -- search <words> [--project <name>] [--json]   or   npm run rules -- show <id> [--json]');
  } catch (err) {
    // A rule problem is printed as it is; the dispatcher adds the "Error:" and the exit code.
    if (err instanceof RulesError) throw new Error(err.message);
    throw err;
  }
}
