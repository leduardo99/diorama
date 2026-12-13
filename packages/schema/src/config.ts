/**
 * The project's export settings, `diorama.config.json` at the project root. Every key is optional and mirrors an export
 * option; a key the exporter does not know is an error, so a typo (`outdir`) never passes as a setting that does nothing.
 */

import { z } from 'zod';

/** What `diorama.config.json` may hold (`apps/cli/project.ts` lists the same keys). */
export const projectConfigSchema = z.strictObject({
  /** A folder to mirror the exported files into (a game's own assets folder). */
  outDir: z.string().min(1),
  /** The export density: `width × scale` px per logical px. */
  scale: z.number().positive(),
  format: z.enum(['png', 'jpeg']),
  /** Columns of a grid or compact sheet. */
  cols: z.number().int().positive(),
  /** Pixels between the items of a grid or compact sheet. */
  gap: z.number().min(0),
}).partial();

export type ProjectConfig = z.infer<typeof projectConfigSchema>;
