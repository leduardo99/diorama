/**
 * What the exporter asks a render backend for: one sheet (`renderRequestSchema`) or a folder's sheets drawn into one
 * image (`renderGroupRequestSchema`). The export command builds these from its flags and checks them here before any
 * browser starts, so a wrong value is one clear message and never a half-written export. Strict: an unknown field is an
 * error.
 */

import { z } from 'zod';

const imageFormat = z.enum(['png', 'jpeg']);

/** The options of one sheet's render. Every one is optional: left out, the sheet's own value (or the default) applies. */
export const renderOptionsSchema = z.strictObject({
  /** The device scale to export at: `width × scale` px per logical px. Left out, the scale the sheet declares. */
  scale: z.number().positive().optional(),
  /** Overrides the sheet's own format. */
  format: imageFormat.optional(),
  /** A review render (`context.preview = true`), written to `review/mockups/`, never to `assets/`. */
  mockup: z.boolean().optional(),
  /** Cut each frame to its drawn pixels and pack them in pages (PNG sheets with frames or directions). */
  trim: z.boolean().optional(),
  /** The largest side of a trimmed page in px (default 4096). */
  maxPage: z.number().int().min(64).optional(),
  /** The atlas JSON is not written; a trimmed sheet needs its atlas, so `trim` does nothing with it. */
  noJson: z.boolean().optional(),
});

/** One sheet of a project: `sheet` is its path under `sheets/` (`props/crate.ts`). */
export const renderRequestSchema = z.strictObject({
  /** The project's name (the atlas `meta.project`). */
  project: z.string().min(1),
  sheet: z.string().min(1),
  options: renderOptionsSchema,
});

/** Several sheets of a project drawn into one image: a uniform grid or a packed rectangle. */
export const renderGroupRequestSchema = z.strictObject({
  project: z.string().min(1),
  /** The sheets under `sheets/` that go into the image, in order (at least one). */
  sheets: z.array(z.string().min(1)).min(1),
  layout: z.enum(['grid', 'compact']),
  /** Pixels between the members (default 0). */
  gap: z.number().min(0).optional(),
  /** A fixed number of columns for a grid. */
  cols: z.number().int().positive().optional(),
  scale: z.number().positive().optional(),
  format: imageFormat.optional(),
  mockup: z.boolean().optional(),
  noJson: z.boolean().optional(),
  /** The file name of the group sheet, without extension (default `<folder>-<layout>`). */
  sheetName: z.string().min(1).optional(),
  /** The folder of `assets/` the group sheet goes in: the path filter the export was given, if any. */
  folder: z.string().min(1).optional(),
  /** A folder to mirror the written files into (a game's own assets folder); the exporter copies, a backend never reads it. */
  outDir: z.string().min(1).optional(),
});

/** A blob's name: the sha256 of its bytes, so a name from an index file can never be a path. */
const blobName = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * One entry of a project's render cache (`.diorama/cache/index/<key>.json`, apps/cli/render/cache.ts): a rendered sheet
 * by what it was rendered with. `reads` is the read-set (tokens and fields of the style lock the render read); a hit
 * needs every one to equal the current value. `pages` and `atlas` name blobs by the sha256 of their bytes; the rest is
 * what the exporter prints and the writer needs, so a hit reproduces a render without running it. `used` is the
 * recency counter of `state.json` when the entry was last stored or served (a counter, never a clock).
 */
export const cacheEntrySchema = z.strictObject({
  reads: z.record(z.string(), z.string()),
  format: imageFormat,
  /** The sheet's pages, then the normal map's, then the emissive map's: `maps` says how many of the last blobs belong to each. */
  pages: z.array(blobName).min(1),
  maps: z.strictObject({ normal: z.number().int().positive().optional(), emissive: z.number().int().positive().optional() }).optional(),
  atlas: blobName.nullable(),
  pagesOwned: z.boolean(),
  label: z.string(),
  frames: z.number().int().nonnegative().optional(),
  trim: z.strictObject({ before: z.number().int().nonnegative(), after: z.number().int().nonnegative() }).optional(),
  used: z.number().int().nonnegative(),
});

/** The index file of one key: the entries rendered under it with different read-sets. */
export const cacheIndexSchema = z.array(cacheEntrySchema);

/** `.diorama/cache/state.json`: the recency counter that orders eviction. */
export const cacheStateSchema = z.strictObject({
  version: z.literal(1),
  tick: z.number().int().nonnegative(),
});

/** What `npm run cache -- info <project> --json` prints. */
export const cacheInfoSchema = z.strictObject({
  project: z.string().min(1),
  /** Entries across every key. */
  entries: z.number().int().nonnegative(),
  /** The size of the stored images and atlases, the number the cap bounds. */
  bytes: z.number().int().nonnegative(),
  capBytes: z.number().int().positive(),
});

/**
 * The stamp of a project's type check (`<project>/.diorama/typecheck.json`, apps/cli/typecheck-stamp.ts): the result of the last
 * check and the key of the sources it was made on. A stamp whose key is not the current key says nothing, and one that does not
 * parse is the same as none.
 */
export const typecheckStampSchema = z.strictObject({
  version: z.literal(1),
  /** The content key of the project's sources, the engine, the lockfile and the TypeScript configuration. */
  key: z.string().regex(/^[0-9a-f]{64}$/),
  ok: z.boolean(),
  /** The errors in the project's own files, one line each in tsc's format. */
  errors: z.array(z.string()),
  /** The errors outside the project (engine and package files it imports), in the same format. */
  otherErrors: z.array(z.string()),
});

/** What `npm run typecheck -- <project> --json` prints. */
export const typecheckReportSchema = z.strictObject({
  project: z.string().min(1),
  ok: z.boolean(),
  /** True when the answer came from the stamp and the compiler did not run. */
  cached: z.boolean(),
  errors: z.array(z.string()),
  /** How many errors lie outside the project, in the engine files it imports. */
  engineErrors: z.number().int().nonnegative(),
  /** How long the step took, in milliseconds. */
  ms: z.number().nonnegative(),
});

export type TypecheckStamp = z.infer<typeof typecheckStampSchema>;
export type TypecheckReport = z.infer<typeof typecheckReportSchema>;
export type CacheEntry = z.infer<typeof cacheEntrySchema>;
export type CacheState = z.infer<typeof cacheStateSchema>;
export type CacheInfo = z.infer<typeof cacheInfoSchema>;
export type RenderOptions = z.infer<typeof renderOptionsSchema>;
export type RenderRequest = z.infer<typeof renderRequestSchema>;
export type RenderGroupRequest = z.infer<typeof renderGroupRequestSchema>;
