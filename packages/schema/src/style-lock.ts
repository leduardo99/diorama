/**
 * The style lock (LOCK-01, D-01, D-02): `style.lock.json` at a project's root, the one place its colors and its look are
 * written down. A theme builds its palette from the tokens here (`tokensOf` of `@diorama/core`), a check reads the same
 * file, and the render cache keys a sheet on what it read of it.
 *
 * It is not the process lock of `npm run example` (`lockSchema` in files.ts, `apps/cli/lock.ts`): everything here is called
 * the style lock.
 *
 * Strict, like every schema of this package: an unknown field is an error, and each problem is `{ code, path, hint }` with
 * the existing codes. The rules that span fields (a ramp may only name tokens that exist, a ramp never lists one token
 * twice) are checked in one pass at the end, at the path of the offending entry.
 */

import { z } from 'zod';
import { isRemovedDirection, removedDirectionHint } from './direction.js';
import { validate, parseJson, type ParsedJson, type SchemaResult } from './issues.js';

const str = z.string().min(1);

/** A color token's value: lowercase `#rrggbb`, so a value reads the same everywhere it is hashed or compared. */
const color = z.string().regex(/^#[0-9a-f]{6}$/, 'a lowercase #rrggbb color such as "#b88d6e"');

/** Where a public palette came from, recorded when one is used (D-35). */
const paletteSource = z.strictObject({ name: str, author: str, url: str, licence: str, accessed: str });

/**
 * The art direction of the project: Diorama makes 2.5D assets, so the one direction is `volume`. The directions it once had
 * were removed on 2026-12-14; a lock that still names one is told so and told what to write, in the words the registry
 * (apps/cli/direction-registry.ts) uses when `check` or `export` meets it first (`./direction.ts`).
 */
const direction = z.string().superRefine((value, ctx) => {
  if (value !== 'volume') {
    const message = isRemovedDirection(value) ? removedDirectionHint(value) : `the direction ${JSON.stringify(value)} is not one Diorama makes: it makes 2.5D assets only. Set "direction" to "volume"`;
    ctx.addIssue({ code: 'custom', message });
  }
}) as unknown as z.ZodType<'volume', string>;

const palette = z.strictObject({
  source: paletteSource.optional(),
  /** Every color of the project by name. Two tokens may hold the same value; they stay two tokens. */
  tokens: z.record(str, color),
  /** Ramps by name: token names from dark to light, in the order they are written. A token may be in several ramps. */
  ramps: z.record(str, z.array(str).min(1)),
  /** The tokens a lone dot of a drawing may use (an eye glint, a spark, D-27). */
  highlights: z.array(str),
});

const outline = z.strictObject({
  mode: z.enum(['none', 'single', 'selective']),
  /** The color of a `single` outline. */
  token: str.optional(),
});

const light = z.union([
  z.strictObject({ direction: z.enum(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) }),
  z.strictObject({ vector: z.tuple([z.number(), z.number(), z.number()]) }),
]);

const camera = z.strictObject({ tilt: z.number(), heightBoost: z.number().optional() });

const override = z.strictObject({
  /** The asset id or glob the deviation covers. */
  target: str,
  /** The field of the lock it deviates from. */
  field: str,
  value: z.unknown(),
  /** Why: required, so a deviation is a decision someone can read (D-06). */
  reason: str,
});

/** `style.lock.json`: the direction, the palette with its ramps and highlights, the outline, the light, the camera, the character scale, the facings and the recorded overrides. */
export const styleLockSchema = z
  .strictObject({
    /** The lock's format version; `style-lock migrate` upgrades an older one. */
    version: z.literal(1),
    direction,
    palette,
    outline,
    light,
    camera,
    scale: z.strictObject({ character: z.number().positive() }),
    /** Facings of a character: 4 (default) or 8. */
    facings: z.union([z.literal(4), z.literal(8)]).optional(),
    overrides: z.array(override),
  })
  .superRefine((lock, ctx) => {
    const tokens = new Set(Object.keys(lock.palette.tokens));
    const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    if (tokens.size === 0) add(['palette', 'tokens'], 'a palette needs at least one token: add a color under a name such as "ink"');
    for (const [name, ramp] of Object.entries(lock.palette.ramps)) {
      const seen = new Set<string>();
      ramp.forEach((token, i) => {
        if (!tokens.has(token)) add(['palette', 'ramps', name, i], `"${token}" is not a token: add it to palette.tokens or use one of its names`);
        else if (seen.has(token)) add(['palette', 'ramps', name], `the ramp lists "${token}" twice: a ramp names each token once, dark to light`);
        seen.add(token);
      });
    }
    lock.palette.highlights.forEach((token, i) => {
      if (!tokens.has(token)) add(['palette', 'highlights', i], `"${token}" is not a token: add it to palette.tokens or use one of its names`);
    });
    if (lock.outline.token !== undefined && !tokens.has(lock.outline.token)) add(['outline', 'token'], `"${lock.outline.token}" is not a token: add it to palette.tokens or use one of its names`);
    if (lock.outline.mode === 'single' && lock.outline.token === undefined) add(['outline', 'token'], 'a single-color outline names its color: set outline.token to a token');
  });

/** A style lock as it reads from the file. */
export type StyleLock = z.infer<typeof styleLockSchema>;

/** Checks a value (already parsed JSON) against the style lock schema. */
export function validateStyleLock(value: unknown): SchemaResult<StyleLock> {
  return validate(value, styleLockSchema);
}

/** Reads the text of a `style.lock.json`; `source` names the file in the lines to print. Never throws. */
export function parseStyleLock(text: string, source = 'style.lock.json'): ParsedJson<StyleLock> {
  return parseJson(text, styleLockSchema, source);
}
