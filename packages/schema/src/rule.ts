/**
 * A rule of the knowledge base (RULE-01, D-21, D-36): one short file `rules/<ID>.json` that says what a good asset does, why,
 * which check enforces it, what to change when it does not, and where the idea comes from. Agents read these through
 * `npm run rules -- search`, so each is a few sentences in Diorama's own words, never a copy of its source.
 *
 * Two licences are kept apart. `sources[].sourceLicence` is what the cited page itself states (provenance: any value, including
 * "none-stated" or "all-rights-reserved", because a rule restated in new words with a citation is fair practice). `content.licence`
 * is the licence of the text stored in this repository, the one the lint holds to a denylist (no NC, ND or unknown).
 *
 * Strict, like every schema of this package: an unknown field is an error and each problem is `{ code, path, hint }`. What a
 * schema cannot see (the id against the filename, hidden characters, the checks that exist) is the lint of tests/docs/rules.test.ts.
 */

import { z } from 'zod';
import { validate, parseJson, type ParsedJson, type SchemaResult } from './issues.js';

const str = z.string().min(1);

/** The areas a rule belongs to: LT light, TX texture, SV silhouette, DP depth and placement (what is inside, in front, touching), UI interface art, PR pre-render framing, CL color, OL outline, TL tile, AN animation, J judgement. */
export const RULE_AREAS = ['LT', 'TX', 'SV', 'DP', 'UI', 'PR', 'CL', 'OL', 'TL', 'AN', 'J'] as const;

/** A rule id: an uppercase area and two digits, such as `CL-02`. It equals the file's name, so two ids that differ only in case cannot both exist. */
export const ruleIdSchema = z.string().regex(new RegExp(`^(${RULE_AREAS.join('|')})-\\d{2}$`), `an id such as "CL-02": ${RULE_AREAS.slice(0, -1).join(', ')} or ${RULE_AREAS[RULE_AREAS.length - 1]}, a dash and two digits`);

/**
 * What a heuristic (A2) rule's promotion is, for one direction (D-08, RULE-02). A rule ships at `warn`: its findings are warnings that a lock
 * override with a reason accepts. It is `promoted` only after the calibration set measured the check (precision and recall) and the maintainer
 * approved it, and then a finding fails `check` for that direction like an exact (A1) one.
 */
const promotionOf = z.strictObject({
  status: z.enum(['warn', 'promoted']),
  /** What the calibration set measured, 0 to 1; recorded with the promotion, and optional while the rule is at `warn`. */
  precision: z.number().min(0).max(1).optional(),
  recall: z.number().min(0).max(1).optional(),
  /** Who approved the promotion; required when `status` is `promoted`. */
  approvedBy: str.optional(),
});

/** The longest statement, in code points (not UTF-16 units): a statement is one sentence an agent reads in a list. */
export const MAX_STATEMENT_CODE_POINTS = 160;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date written YYYY-MM-DD').refine(text => {
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}, 'a real calendar date written YYYY-MM-DD');

/**
 * The review images a judgment rule is served by (D-26): the pictures `npm run review` writes for a reviewer to look at. This is the one list of their names;
 * the command (`apps/cli/commands/review.ts`) and the rules read it from here.
 */
export const REVIEW_KINDS = ['gray', 'silhouette', 'flipped', 'one-to-one', 'side-by-side', 'filmstrip', 'onion-skin'] as const;

/** One review image. */
export type ReviewKind = (typeof REVIEW_KINDS)[number];

/** A page the rule is based on, with how it was read (D-21: a primary source actually read). */
const source = z.strictObject({
  title: str,
  author: str,
  url: z.url(),
  /** The day the page was read. */
  accessed: isoDate,
  /** What the page itself says about its licence, as provenance only: "none-stated", "all-rights-reserved", "CC BY 4.0" ... */
  sourceLicence: str,
});

const appliesTo = z.strictObject({
  /** The outline modes of the lock it applies to; absent for any. */
  outline: z.array(z.enum(['none', 'single', 'selective'])).optional(),
  /** Words that find the rule in a search. May be empty. */
  tags: z.array(str),
});

/** A rule file. */
export const ruleSchema = z
  .strictObject({
    id: ruleIdSchema,
    title: str,
    /** One sentence, in Diorama's words, at most 160 code points: what the rule asks. */
    statement: str.refine(text => [...text].length <= MAX_STATEMENT_CODE_POINTS, `a statement of at most ${MAX_STATEMENT_CODE_POINTS} characters: one short sentence`),
    /** The reason, printed by `rules show`. */
    why: str,
    /** `A1` is exact and measured, `A2` is measured against a threshold, `J` is a judgement for a reviewer. */
    tier: z.enum(['A1', 'A2', 'J']),
    /** The art directions the rule applies to: `volume`, the one direction Diorama has (the list stays so a later direction can share a rule). */
    direction: z.array(z.enum(['volume'])).min(1),
    appliesTo,
    /** The id of the check that enforces it; null when none does (not allowed for an A1 rule: the lint says so, and a judgment rule has none by the schema). */
    check: str.nullable(),
    /** The review images a judgment (`J`) rule is looked at in: required for tier J and not allowed on any other tier, because only a judgment is shown instead of measured. */
    review: z.array(z.enum(REVIEW_KINDS)).min(1).optional(),
    /** What the check holds the asset to, in words or a number. */
    threshold: z.union([z.number(), str]).optional(),
    /** What to change when the rule is broken, one sentence. */
    fix: str,
    sources: z.array(source).min(1),
    /** The text stored here is original, under the licence of this repository. */
    content: z.strictObject({ origin: z.literal('original'), licence: str }),
    /** A rule is a `draft` until the maintainer approves its text (D-21); `approvedBy` then names who. */
    status: z.enum(['draft', 'approved']),
    approvedBy: str.optional(),
    /** The promotion of a heuristic (A2) rule, per direction (D-08): absent for the other tiers, and for an A2 rule whose check is not calibrated it says `warn`. */
    promotion: z.strictObject({ volume: promotionOf }).optional(),
  })
  .superRefine((rule, ctx) => {
    if (rule.status === 'approved' && rule.approvedBy === undefined) ctx.addIssue({ code: 'custom', path: ['approvedBy'], message: 'an approved rule says who approved it: set approvedBy' });
    if (rule.tier === 'J' && rule.review === undefined) ctx.addIssue({ code: 'custom', path: ['review'], message: 'a judgment (J) rule names the review image that serves it: set review, for example ["gray"]' });
    if (rule.tier === 'J' && rule.check !== null) ctx.addIssue({ code: 'custom', path: ['check'], message: 'a judgment (J) rule has no check: it is looked at in a review image, never passed or failed. Set check to null' });
    if (rule.tier !== 'J' && rule.review !== undefined) ctx.addIssue({ code: 'custom', path: ['review'], message: 'only a judgment (J) rule has review images: an exact rule is enforced by a check' });
    if (rule.promotion !== undefined && rule.tier !== 'A2') ctx.addIssue({ code: 'custom', path: ['promotion'], message: 'only a heuristic (A2) rule has a promotion: an exact (A1) rule always fails and a judgment (J) rule is never measured' });
    if (rule.promotion?.volume.status === 'promoted') {
      if (rule.promotion.volume.approvedBy === undefined) ctx.addIssue({ code: 'custom', path: ['promotion', 'volume', 'approvedBy'], message: 'a promoted rule says who approved the promotion: set approvedBy' });
      if (rule.promotion.volume.precision === undefined || rule.promotion.volume.recall === undefined) ctx.addIssue({ code: 'custom', path: ['promotion', 'volume'], message: 'a promoted rule records the precision and recall the calibration set measured: set precision and recall' });
    }
    if (rule.promotion !== undefined && !rule.direction.includes('volume')) ctx.addIssue({ code: 'custom', path: ['promotion', 'volume'], message: 'a promotion names a direction the rule applies to: add "volume" to direction' });
    if (rule.status === 'draft' && rule.approvedBy !== undefined) ctx.addIssue({ code: 'custom', path: ['approvedBy'], message: 'a draft rule has no approvedBy: it is set when the status becomes "approved"' });
  });

/** A rule file as it reads. */
export type Rule = z.infer<typeof ruleSchema>;

/** The scope a search is held to: the project's direction and the outline mode of its lock. */
const scope = z.strictObject({
  direction: z.enum(['volume']).optional(),
  outline: z.enum(['none', 'single', 'selective']).optional(),
});

/** What `npm run rules -- search --json` prints: at most five rules, best first, each with its enforcing check and one citation. */
export const rulesSearchResultSchema = z.strictObject({
  query: z.string(),
  scope,
  results: z
    .array(
      z.strictObject({
        id: ruleIdSchema,
        title: str,
        statement: str,
        tier: z.enum(['A1', 'A2', 'J']),
        check: str.nullable(),
        /** The review images of a judgment rule; absent for the others. */
        review: z.array(z.enum(REVIEW_KINDS)).optional(),
        citation: z.strictObject({ title: str, author: str, url: z.url(), accessed: isoDate }),
        score: z.number(),
      }),
    )
    .max(5),
});

/** The result of a rules search as printed with `--json`. */
export type RulesSearchResult = z.infer<typeof rulesSearchResultSchema>;

/** Checks a value (already parsed JSON) against the rule schema. */
export function validateRule(value: unknown): SchemaResult<Rule> {
  return validate(value, ruleSchema);
}

/** Reads the text of a rule file; `source` names the file in the lines to print. Never throws. */
export function parseRule(text: string, source = 'rule.json'): ParsedJson<Rule> {
  return parseJson(text, ruleSchema, source);
}
