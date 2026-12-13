/**
 * What the New project tab asks for besides a name: the look the project starts from (D-28). A direction (pixel, painted, 2.5D)
 * and, for pixel, a size preset described by its measure, or a palette of the person's own that the server has parsed and stored
 * (`POST /__api/palette-upload`, apps/server/src/palette-upload.ts). `newProjectBody` is the job the tab posts; the server's
 * `jobRequestSchema` (@diorama/schema) and `cliArgs` (apps/server/src/cli-args.ts) take it from there.
 */

import { NEW_PROJECT_DIRECTIONS, PALETTE_UPLOAD_MAX_BYTES, PIXEL_PRESET_IDS } from '@diorama/schema';
import { DEFAULT_CHARACTER } from './genres';

/** The directions a project starts from, in the order the picker lists them. The 2.5D choice is `volume` for the command. */
export const DIRECTIONS = NEW_PROJECT_DIRECTIONS;
export type Direction = (typeof DIRECTIONS)[number];

/** The size presets of a pixel project, in the order the picker lists them (templates/presets/pixel-*.json). */
export const PIXEL_PRESETS = PIXEL_PRESET_IDS;
export type PixelPreset = (typeof PIXEL_PRESETS)[number];

/**
 * The measure each preset is described by: the height of a standing character in pixels and the most colors its palette has.
 * They are the preset files' own numbers (`pixel.size` and `pixel.colors`); tests/viewer/new-project.test.ts reads the files and
 * fails when these drift from them. The outline is the same single line in all three.
 */
export const PRESET_MEASURES: Record<PixelPreset, { size: number; colors: number }> = {
  'pixel-16': { size: 16, colors: 16 },
  'pixel-32': { size: 32, colors: 32 },
  'pixel-48': { size: 48, colors: 32 },
};

/**
 * Whether the tab's choice is pixel art: the one that takes a size and a palette and no kind of game. It is the form's choice of what
 * to start, not a test of a project's lock (which only apps/cli/directions.ts makes, `tests/cli/direction-conformance.test.ts`).
 */
export const isPixelChoice = (choice: Direction): boolean => choice === 'pixel';

/** A new project starts as the 2.5D one it always was; pixel starts from the middle preset, like the command. */
export const DEFAULT_DIRECTION: Direction = 'volume';
export const DEFAULT_PIXEL_PRESET: PixelPreset = 'pixel-32';

/** An uploaded palette's size limit, shared with the server so the dialog refuses a big file before sending it. */
export const PALETTE_MAX_BYTES = PALETTE_UPLOAD_MAX_BYTES;

/** What the tab collects. Empty strings mean "not chosen", like in the rest of the New dialog's form. */
export interface NewProjectForm {
  name: string;
  style: boolean;
  /** The kind of game (a space preset), or '' for none yet. Not for a pixel project, whose lock has no camera of a theme to read. */
  genre: string;
  character: string;
  direction: Direction;
  preset: string;
  /** The name an upload was stored under (`<sha256>.<ext>`), or ''. Pixel only. */
  palette: string;
}

/** The `new-project` job for the form: only what the command reads, and nothing empty. A pixel project has no genre. */
export function newProjectBody(form: NewProjectForm): Record<string, unknown> {
  const body: Record<string, unknown> = { command: 'new-project', name: form.name, style: form.style, direction: form.direction };
  if (isPixelChoice(form.direction)) {
    if (form.preset) body.preset = form.preset;
    if (form.palette) body.palette = form.palette;
  } else if (form.genre) {
    body.genre = form.genre;
    if (form.character) body.character = form.character;
  }
  return body;
}

/** The command a terminal runs for the same form, shown beside the dialog's button. `file` is the palette file's name as the person knows it. */
export function newProjectLine(form: NewProjectForm, file: string, placeholder: string): string {
  const parts = [`npm run new-project -- ${form.name || placeholder}`];
  if (form.style) parts.push('--style');
  parts.push(`--direction ${form.direction}`);
  if (isPixelChoice(form.direction)) {
    if (form.preset) parts.push(`--preset ${form.preset}`);
    if (form.palette && file) parts.push(`--palette ${file}`);
  } else if (form.genre) {
    parts.push(`--genre ${form.genre}`);
    if (form.character && form.character !== DEFAULT_CHARACTER) parts.push(`--character ${form.character}`);
  }
  return parts.join(' ');
}

/** The bytes of a file as base64, in slices so a large file does not overflow the argument limit of `String.fromCharCode`. */
export function base64Of(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
