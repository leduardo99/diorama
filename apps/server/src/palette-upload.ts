/**
 * The palette upload of the New project dialog (`POST /__api/palette-upload`, D-28): the person picks a `.hex`, `.gpl` or PNG
 * file of swatches, the server reads it with the importer's pure functions (apps/cli/palette-import.ts, the same ones `npm run
 * palette -- import` runs), answers the ramps it proposes so the dialog can show them, and keeps the bytes so the `new-project`
 * job can read them. What it keeps, and how:
 *
 * - Nothing is stored before the file parses: a refused upload leaves no trace.
 * - The size is capped before anything is decoded or parsed (`PALETTE_UPLOAD_MAX_BYTES`), and a PNG with more colors than a
 *   palette has is refused by the importer.
 * - The file is stored as `.diorama/uploads/<sha256 of its bytes>.<ext>` through the workspace, so it is atomic, inside the
 *   write allowlist, and the same palette twice is the same name. The name the person gave the file is read for its extension and
 *   never stored or answered.
 * - The job receives that name and nothing else (`PALETTE_UPLOAD_NAME`, apps/server/src/cli-args.ts). No route serves an
 *   upload back: only the `new-project` job reads it.
 *
 * It takes the importer from apps/cli/palette-import.ts, which reaches no disk (png.ts uses zlib only), never
 * apps/cli/commands/palette.ts, which reads files itself. Tested in tests/server/palette-upload.test.ts.
 */

import { createHash } from 'node:crypto';
import { paletteImportSchema, PALETTE_UPLOAD_MAX_BYTES, type PaletteImport } from '@diorama/schema';
import { MAX_COLORS, parseGplPalette, parseHexPalette, proposeRamps, swatchesFromPng } from '../../cli/palette-import';
import { PALETTE_UPLOAD_DIR } from './cli-args';
import type { Workspace } from './workspace';

/** What a refused upload says, to branch on: the viewer shows its own sentence for each code and the importer's reason beside it. */
export type PaletteErrorCode = 'palette.too-large' | 'palette.bad-type' | 'palette.bad-content' | 'palette.too-many-colors';

/** An upload the server refuses (a 400): too big, of a type that is no palette file, or that does not parse. */
export class PaletteError extends Error {
  constructor(
    readonly code: PaletteErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PaletteError';
  }
}

/** The room base64 needs for `PALETTE_UPLOAD_MAX_BYTES` (4 characters per 3 bytes, with its padding): the route refuses a longer body unread. */
export const PALETTE_UPLOAD_MAX_BASE64 = Math.ceil(PALETTE_UPLOAD_MAX_BYTES / 3) * 4;

/** The kinds of palette file, by extension. */
const KINDS = ['hex', 'gpl', 'png'] as const;
type Kind = (typeof KINDS)[number];

const extensionOf = (name: string): Kind => {
  const dot = name.lastIndexOf('.');
  const ext = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  if (!(KINDS as readonly string[]).includes(ext)) throw new PaletteError('palette.bad-type', 'A palette is a .hex, .gpl or .png file.');
  return ext as Kind;
};

/** The colors of the bytes, by the file's kind. The importer throws an Error that says what is wrong with the file. */
function colorsOf(kind: Kind, bytes: Buffer): string[] {
  try {
    if (kind === 'hex') return parseHexPalette(bytes.toString('utf8'));
    if (kind === 'gpl') return parseGplPalette(bytes.toString('utf8'));
    return swatchesFromPng(bytes);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PaletteError(message.includes(`more than ${MAX_COLORS} colors`) ? 'palette.too-many-colors' : 'palette.bad-content', message);
  }
}

/**
 * Checks an upload and, only when it parses, stores it. `name` is the file's name (its extension is read, nothing else) and
 * `content` its bytes in base64 (already checked against the base64 alphabet by `paletteUploadBodySchema`). Answers the stored
 * name and the importer's proposal; throws a `PaletteError` for a file that is too big, of another type or not a palette.
 */
export async function storePaletteUpload(ws: Workspace, body: { name: string; content: string }): Promise<{ upload: string; proposal: PaletteImport }> {
  if (body.content.length > PALETTE_UPLOAD_MAX_BASE64) throw new PaletteError('palette.too-large', `The file is bigger than ${PALETTE_UPLOAD_MAX_BYTES / (1024 * 1024)} MB: that is not a palette.`);
  const kind = extensionOf(body.name);
  const bytes = Buffer.from(body.content, 'base64');
  if (bytes.length > PALETTE_UPLOAD_MAX_BYTES) throw new PaletteError('palette.too-large', `The file is bigger than ${PALETTE_UPLOAD_MAX_BYTES / (1024 * 1024)} MB: that is not a palette.`);
  if (bytes.length === 0) throw new PaletteError('palette.bad-content', 'The file is empty.');

  const proposal = proposeRamps(colorsOf(kind, bytes));
  const checked = paletteImportSchema.safeParse(proposal);
  if (!checked.success) throw new PaletteError('palette.bad-content', 'The proposal does not fit its schema (a bug in the importer).');

  const upload = `${createHash('sha256').update(bytes).digest('hex')}.${kind}`;
  await ws.mkdir(PALETTE_UPLOAD_DIR);
  await ws.writeFile(`${PALETTE_UPLOAD_DIR}/${upload}`, bytes);
  return { upload, proposal };
}
