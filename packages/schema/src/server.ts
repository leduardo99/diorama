/**
 * The JSON the local API (`apps/server`) reads: the bodies of its routes, the trash manifest it keeps on disk, the progress
 * lines a job's command prints and the one thing the catalog needs of an atlas. A body that does not fit is a 400 with the
 * first issue (`{ code, path, hint }`) before any file is touched.
 *
 * The bodies of delete and restore are strict: they have the fields the viewer sends and no others. A job request is typed
 * on the fields its command reads and open to the rest, because the viewer's "New" dialog posts its whole form (every field
 * of every tab) with the command it asks for.
 */

import { z } from 'zod';
import { outfitSchema, sceneSchema } from './files.js';

const str = z.string();

/** The delete of one exported asset: its project, the image's path under `assets/`, and whether its sheet goes too. */
export const deleteBodySchema = z.strictObject({ project: str, subpath: str, deleteSheet: z.boolean().optional() });

/** The undo of an asset delete: the project and the trash entry. */
export const restoreBodySchema = z.strictObject({ project: str, trashId: str });

/** The delete of a whole project of `projects/`. */
export const deleteProjectBodySchema = z.strictObject({ project: str });

/** The undo of a project delete. */
export const restoreProjectBodySchema = z.strictObject({ project: str, trashId: str });

/** What the "New" form leaves as text or a number (a frame count the dialog keeps as text, a script may send as a number). */
const textOrNumber = z.union([str, z.number()]);

const onProject = { project: str };

/**
 * A request to run a command as a job (`POST /__api/jobs`), by `command`: each command's fields are typed and a field it
 * does not read is refused (`schema.unknown-key`), so a body carries nothing `apps/server/src/cli-args.ts` would not use.
 */
export const jobRequestSchema = z.discriminatedUnion('command', [
  z.strictObject({ command: z.literal('new-project'), name: str, style: z.boolean().optional(), genre: str.optional(), character: textOrNumber.optional() }),
  z.strictObject({
    command: z.literal('new-asset'),
    ...onProject,
    subpath: str,
    engine: z.enum(['volume', 'rig']),
    frames: textOrNumber,
    size: str.optional(),
    fps: textOrNumber.optional(),
    directions: str.optional(),
    skeleton: str.optional(),
    clip: str.optional(),
  }),
  z.strictObject({ command: z.literal('new-kit'), ...onProject, kit: str }),
  z.strictObject({ command: z.literal('new-outfit-character'), ...onProject, name: str, from: str, outfit: outfitSchema, force: z.boolean().optional() }),
  z.strictObject({ command: z.literal('new-scene'), ...onProject, name: str, scene: sceneSchema, force: z.boolean().optional() }),
  z.strictObject({ command: z.literal('gear-items'), ...onProject, force: z.boolean().optional() }),
  z.strictObject({
    command: z.literal('export'),
    ...onProject,
    subpath: str.optional(),
    subpaths: z.array(str).optional(),
    sheet: str.optional(),
    gap: textOrNumber.optional(),
    cols: textOrNumber.optional(),
    both: z.boolean().optional(),
    mockup: z.boolean().optional(),
  }),
  z.strictObject({ command: z.literal('example') }),
]);

/** The manifest a delete leaves in the trash beside the files it moved (`apps/server/src/assets-fs.ts`). */
export const trashManifestSchema = z.strictObject({
  id: str.optional(),
  project: str,
  /** Where the project lived when the asset was deleted. */
  root: z.enum(['projects', 'examples', 'tests/fixtures']).optional(),
  subpath: str,
  deletedAt: str.optional(),
  files: z.array(z.strictObject({ kind: z.enum(['image', 'atlas', 'sheet']), area: z.enum(['assets', 'sheets']), rel: str })),
});

/** The line `apps/cli/export.ts --progress` prints on stderr for each finished sheet. */
export const progressLineSchema = z.strictObject({
  diorama: z.literal('progress'),
  done: z.number().int(),
  total: z.number().int(),
  sheet: str.optional(),
});

/**
 * What the catalog needs of an atlas: a JSON object whose `meta`, when there is one, is an object. The catalog reads each
 * field it lists defensively, so atlases of older exports and sheets with a game's own `data` still list; the exporter's
 * strict `atlasSchema` is what `check` and the export hold an atlas to.
 */
export const atlasMetaReadSchema = z.looseObject({ meta: z.looseObject({}).optional() });

/**
 * The query of `GET /__api/preview`: a sheet page's image from the render cache. `project` and `sheet` are ids that the server's
 * workspace resolves (never paths it opens as given); `page` is the page of a trimmed sheet, 0 when left out; `v` is a cache-buster
 * the viewer adds (the asset's modification times), which the server ignores. Strict: any other field is an error.
 */
export const previewQuerySchema = z.strictObject({
  project: str.min(1),
  sheet: str.min(1),
  page: z.string().regex(/^\d{1,4}$/).optional(),
  v: str.max(200).optional(),
});
