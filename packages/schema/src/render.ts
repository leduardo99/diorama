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

export type RenderOptions = z.infer<typeof renderOptionsSchema>;
export type RenderRequest = z.infer<typeof renderRequestSchema>;
export type RenderGroupRequest = z.infer<typeof renderGroupRequestSchema>;
