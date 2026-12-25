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
 *
 * Version 2 is current. Version 1 had two more palette fields that only the removed pixel direction used (`highlights` and
 * `source`); a version 1 file still reads, validated as version 1 and converted in memory to the version 2 value, so a project
 * that has not been migrated keeps exporting. `style-lock migrate` rewrites the file as version 2.
 */

import { z } from 'zod';
import { isRemovedDirection, removedDirectionHint } from './direction.js';
import { formatIssues, validate, parseJson, type ParsedJson, type SchemaResult } from './issues.js';

const str = z.string().min(1);

/** A color token's value: lowercase `#rrggbb`, so a value reads the same everywhere it is hashed or compared. */
const color = z.string().regex(/^#[0-9a-f]{6}$/, 'a lowercase #rrggbb color such as "#b88d6e"');

/** Where a public palette came from: a version 1 field that the version 2 lock does not have. */
const paletteSourceV1 = z.strictObject({ name: str, author: str, url: str, licence: str, accessed: str });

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

/** Every color of the project by name. Two tokens may hold the same value; they stay two tokens. */
const tokensOf = z.record(str, color);
/** Ramps by name: token names from dark to light, in the order they are written. A token may be in several ramps. */
const rampsOf = z.array(str).min(1);

/**
 * The tokens that glow (VOL-02, D-13): names of `palette.tokens` whose color the emissive map is made of. Optional, so a lock without it is read as it always was.
 * The names must be tokens, and each one's color must be its own: a token that shares the emissive token's color would light a region by coincidence.
 */
const emissive = z.array(str);

const palette = z.strictObject({ tokens: tokensOf, ramps: z.record(str, rampsOf), emissive: emissive.optional() });

/** The version 1 palette: the same, with the two fields version 2 dropped. */
const paletteV1 = z.strictObject({
  source: paletteSourceV1.optional(),
  tokens: tokensOf,
  ramps: z.record(str, rampsOf),
  highlights: z.array(str),
});

const outline = z.strictObject({
  mode: z.enum(['none', 'single', 'selective']),
  /** The color of a `single` outline. */
  token: str.optional(),
  /**
   * The width of the outline in px at camera scale 1: the one number the contour of every object and the line round every part of a material are drawn with (D-36). Lines
   * inside a surface take half of it. Optional: a lock without it leaves the widths to the theme.
   */
  weight: z.number().positive().optional(),
});

/**
 * A volume material (D-20, D-36): what a face made of it looks like. `ramp` is a ramp of the palette (5 steps are best: a face in shadow still has a darker one for
 * its joints), `pattern` a surface pattern (`blocks`, `cobble`, `shingle`, `planks`, `weave`, `grain`, or one the project defines), `brush` the brush of its lips and cracks
 * (`clean`, `ribbon`, `chalk`, `bristle`, or the project's) and `scale` makes its stones or boards larger (default 1). The ramp is checked here; the engine
 * refuses a pattern or a brush nobody defined when the material is used, since a project may define its own.
 */
const material = z.strictObject({
  ramp: str,
  pattern: str,
  brush: str,
  scale: z.number().positive().optional(),
});

/**
 * The two numbers a volume project's light has besides where it comes from (VOL-01, D-26): `elevation`, how high the light stands above the ground in
 * degrees (0 on the horizon, 90 straight down; default 45) and `ambient`, the light a face turned away from it still receives (0 to 1; default 0.35).
 * The defaults are what every project's camera had before the lock carried them, so a lock without the two fields renders as it did.
 */
const lightLevels = {
  elevation: z.number().min(0).max(90).optional(),
  ambient: z.number().min(0).max(1).optional(),
};

/** Where the light comes from: one of eight sides of the screen, or a vector (x right, y down the screen: its z is not read, `elevation` says how high). */
const light = z.union([
  z.strictObject({ direction: z.enum(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']), ...lightLevels }),
  z.strictObject({ vector: z.tuple([z.number(), z.number(), z.number()]), ...lightLevels }),
]);

const camera = z.strictObject({ tilt: z.number(), heightBoost: z.number().optional() });

/**
 * The maps a volume project's sheets carry besides their color (VOL-02, D-14), all opt-in: `normal` and `emissive` ask for those maps, and `budgetMb` is the
 * texture memory one sheet and its maps may take before `inspect` warns (default 64, a 4096 x 4096 RGBA8 texture). A lock without `maps` asks for none and pays
 * no memory for them.
 */
const maps = z.strictObject({
  normal: z.boolean().optional(),
  emissive: z.boolean().optional(),
  budgetMb: z.number().positive().optional(),
});

const override = z.strictObject({
  /** The asset id or glob the deviation covers. */
  target: str,
  /** The field of the lock it deviates from. */
  field: str,
  value: z.unknown(),
  /** Why: required, so a deviation is a decision someone can read (D-06). */
  reason: str,
});

/** The fields version 1 and version 2 share. */
const common = {
  direction,
  outline,
  light,
  camera,
  scale: z.strictObject({ character: z.number().positive() }),
  /** The volume materials by name, for `materialStyle` of `@diorama/volume`; absent means none. */
  materials: z.record(str, material).optional(),
  /** The maps the project's sheets carry besides their color; absent means none. */
  maps: maps.optional(),
  /** Facings of a character: 4 (default) or 8. */
  facings: z.union([z.literal(4), z.literal(8)]).optional(),
  overrides: z.array(override),
};

/** What the two versions check across fields, in one pass: a ramp and an outline only name tokens that exist, a ramp names a token once, a material names a ramp that exists. */
function checkTokens(
  lock: { palette: { tokens: Record<string, string>; ramps: Record<string, string[]> }; outline: { mode: string; token?: string }; materials?: Record<string, { ramp: string }> },
  ctx: z.RefinementCtx,
): Set<string> {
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
  if (lock.outline.token !== undefined && !tokens.has(lock.outline.token)) add(['outline', 'token'], `"${lock.outline.token}" is not a token: add it to palette.tokens or use one of its names`);
  if (lock.outline.mode === 'single' && lock.outline.token === undefined) add(['outline', 'token'], 'a single-color outline names its color: set outline.token to a token');
  for (const [name, { ramp }] of Object.entries(lock.materials ?? {})) {
    if (!Object.hasOwn(lock.palette.ramps, ramp)) add(['materials', name, 'ramp'], `the material "${name}" names the ramp "${ramp}", which is not in palette.ramps: add it there or use one of ${Object.keys(lock.palette.ramps).join(', ') || 'its names (there are none yet)'}`);
  }
  return tokens;
}

/** The emissive tokens are tokens, are listed once, and keep a color no other token has (else that other token would light up with it). */
function checkEmissive(palette: { tokens: Record<string, string>; emissive?: string[] }, tokens: Set<string>, ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  (palette.emissive ?? []).forEach((name, i) => {
    const at = ['palette', 'emissive', i];
    if (!tokens.has(name)) {
      ctx.addIssue({ code: 'custom', path: at, message: `"${name}" is not a token: add it to palette.tokens or use one of its names` });
      return;
    }
    if (seen.has(name)) ctx.addIssue({ code: 'custom', path: at, message: `"${name}" is listed twice: list each emissive token once` });
    seen.add(name);
    const twin = Object.keys(palette.tokens).find(other => other !== name && palette.tokens[other] === palette.tokens[name]);
    if (twin) ctx.addIssue({ code: 'custom', path: at, message: `"${name}" has the same color as "${twin}" (${palette.tokens[name]}): an emissive token's color must be its own, or "${twin}" would glow wherever it is drawn. Give one of them another color` });
  });
}

/** `style.lock.json`, version 2: the direction, the palette with its ramps, the outline, the light, the camera, the character scale, the materials, the facings and the recorded overrides. */
export const styleLockSchema = z
  .strictObject({
    /** The lock's format version; `style-lock migrate` upgrades an older one. */
    version: z.literal(2),
    palette,
    ...common,
  })
  .superRefine((lock, ctx) => {
    const tokens = checkTokens(lock, ctx);
    checkEmissive(lock.palette, tokens, ctx);
  });

/** A version 1 lock, which only `parseStyleLock` and `validateStyleLock` read, to convert it: its palette also had `highlights` and `source`. */
const styleLockV1Schema = z
  .strictObject({
    version: z.literal(1),
    palette: paletteV1,
    ...common,
  })
  .superRefine((lock, ctx) => {
    const tokens = checkTokens(lock, ctx);
    lock.palette.highlights.forEach((token, i) => {
      if (!tokens.has(token)) ctx.addIssue({ code: 'custom', path: ['palette', 'highlights', i], message: `"${token}" is not a token: add it to palette.tokens or use one of its names` });
    });
  });

/** A style lock as it reads from the file. */
export type StyleLock = z.infer<typeof styleLockSchema>;

/** The version 1 value as the version 2 lock: `palette.highlights` and `palette.source` are dropped, the rest stays as it was written. */
function upgradeV1(value: z.infer<typeof styleLockV1Schema>): StyleLock {
  const { highlights: _highlights, source: _source, ...palette } = value.palette;
  return { ...value, version: 2, palette };
}

/** Checks a value (already parsed JSON): a version 1 lock against the version 1 schema, then converted; anything else against version 2. */
export function validateStyleLock(value: unknown): SchemaResult<StyleLock> {
  if (typeof value === 'object' && value !== null && (value as { version?: unknown }).version === 1) {
    const result = validate(value, styleLockV1Schema);
    return result.ok ? { ok: true, value: upgradeV1(result.value) } : result;
  }
  return validate(value, styleLockSchema);
}

/** Reads the text of a `style.lock.json` of version 2, or of version 1 converted in memory to version 2; `source` names the file in the lines to print. Never throws. */
export function parseStyleLock(text: string, source = 'style.lock.json'): ParsedJson<StyleLock> {
  const json = parseJson(text, z.unknown(), source);
  if (!json.ok) return json;
  const result = validateStyleLock(json.value);
  return result.ok ? result : { ok: false, issues: result.issues, lines: formatIssues(source, result.issues) };
}
