/**
 * The commands the viewer runs as jobs (`POST /__api/jobs`, apps/server/src/app.ts): a request from the "New" dialog, the customizer, the
 * scene painter, an export or "Try the sample" becomes an apps/cli/ script and its arguments (the layout of
 * docs/ARCHITECTURE.md: new-asset writes src/ + sheets/, new-scene src/scenes/ + sheets/scenes/, gear-items sheets/gear/,
 * new-outfit-character src/characters/<name>/ + sheets/characters/<name>/; export takes paths relative to sheets/; example
 * copies the sample into projects/ and exports it there).
 *
 * The viewer's projects are those of projects/ alone, so a project is passed to the scripts as `projects/<name>`: what the
 * viewer saves never lands in a sample of examples/, even when no project of that name is left (a bare name would find
 * examples/<name> then). The scripts do all the validation; this only rejects values that would be read as flags or paths.
 * Tested in tests/server/cli-args.test.ts.
 */

import { NEW_PROJECT_DIRECTIONS, PALETTE_UPLOAD_NAME, PIXEL_PRESET_IDS } from '@diorama/schema';

/** Where `POST /__api/palette-upload` stores an upload (apps/server/src/palette-upload.ts), under the repository the job runs in. */
export const PALETTE_UPLOAD_DIR = '.diorama/uploads';

/** What an export request exports: `subpaths` (a list) or `subpath` (one), each checked like any value. */
function exportSubpaths(body: any): string[] {
  const list: unknown[] = Array.isArray(body.subpaths) ? body.subpaths : body.subpath !== undefined ? [body.subpath] : [];
  return list.map((value) => String(value ?? '').trim()).filter(Boolean).map((value) => {
    if (value.startsWith('-')) throw new Error('subpath cannot start with "-".');
    return value;
  });
}

/** The commands the jobs run (`POST /__api/jobs`). */
export const CLI_COMMANDS = ['new-project', 'new-asset', 'new-kit', 'new-outfit-character', 'new-scene', 'gear-items', 'export', 'example'] as const;

/** The kits `new-kit` starts (apps/cli/kits.ts): the viewer's empty project offers the scenery and gear ones. */
export const KITS = ['scenery', 'gear', 'vfx', 'items'] as const;

/**
 * The script and arguments for a request's body (`node --import tsx <args>`). `outfitFile` is where the handler saved the
 * outfit (or scene) of a new-outfit-character / new-scene request. Throws an Error with the message to answer on a bad request.
 */
export function cliArgs(body: any, outfitFile?: string): string[] {
  const str = (v: unknown, field: string): string => {
    const s = String(v ?? '').trim();
    if (!s) throw new Error(`${field} is required.`);
    if (s.startsWith('-')) throw new Error(`${field} cannot start with "-".`);
    return s;
  };
  const optional = (v: unknown, field: string): string | undefined =>
    String(v ?? '').trim() ? str(v, field) : undefined;
  const project = (v: unknown): string => {
    const name = str(v, 'project');
    if (name.includes('/') || name.includes('\\') || name.startsWith('.')) throw new Error('project must be the name of a project in projects/.');
    return `projects/${name}`;
  };
  switch (body?.command) {
    case 'new-project': {
      const args = ['apps/cli/cli.ts', 'new-project', str(body.name, 'name')];
      if (body.style) args.push('--style');
      // The look the project starts from (D-28): a size preset is the style lock of a pixel project, and the palette is an upload
      // by the name the upload route gave it, never a path: the script reads it from the store, so nothing a person typed is an argument.
      const direction = optional(body.direction, 'direction');
      if (direction) {
        if (!(NEW_PROJECT_DIRECTIONS as readonly string[]).includes(direction)) throw new Error(`direction must be ${NEW_PROJECT_DIRECTIONS.join(', ')}.`);
        args.push('--direction', direction);
      }
      const preset = optional(body.preset, 'preset');
      if (preset) {
        if (!(PIXEL_PRESET_IDS as readonly string[]).includes(preset)) throw new Error(`preset must be ${PIXEL_PRESET_IDS.join(', ')}.`);
        args.push('--preset', preset);
      }
      const palette = optional(body.palette, 'palette');
      if (palette) {
        if (!PALETTE_UPLOAD_NAME.test(palette)) throw new Error('palette must be the name a palette upload answered.');
        args.push('--palette', `${PALETTE_UPLOAD_DIR}/${palette}`);
      }
      // The kind of game: a space preset (packages/volume/src/space.ts), which the script checks, and the character's height.
      const genre = optional(body.genre, 'genre');
      if (genre) {
        args.push('--genre', genre);
        const character = optional(body.character, 'character');
        if (character) args.push('--character', character);
      }
      return args;
    }
    case 'new-kit': {
      const kit = str(body.kit, 'kit');
      if (!(KITS as readonly string[]).includes(kit)) throw new Error(`kit must be ${KITS.join(', ')}.`);
      return ['apps/cli/cli.ts', 'new-kit', project(body.project), kit];
    }
    case 'new-asset': {
      // The subpath is sheets/<subpath>.ts (kebab-case names joined by "/"); the drawing goes in src/.
      const engine = str(body.engine, 'engine');
      if (engine !== 'volume' && engine !== 'rig') throw new Error('engine must be volume or rig.');
      const args = [
        'apps/cli/cli.ts', 'new-asset', project(body.project), str(body.subpath, 'subpath'),
        `--engine=${engine}`,
        `--frames=${str(body.frames, 'frames')}`,
      ];
      // Both turn to face other directions.
      const directions = optional(body.directions, 'directions');
      if (directions) args.push(`--directions=${directions}`);
      if (engine === 'volume') {
        args.push(`--size=${str(body.size, 'size')}`, `--fps=${str(body.fps, 'fps')}`);
      } else {
        // A rig clip takes the cell of its skeleton and plays at the speed its seconds set: no --size, no --fps.
        // The first clip of a character folder creates src/<folder>/character.ts. Without --clip the script uses the file name when it is a clip name.
        args.push(`--skeleton=${str(body.skeleton, 'skeleton')}`);
        const clip = optional(body.clip, 'clip');
        if (clip) args.push(`--clip=${clip}`);
      }
      return args;
    }
    case 'gear-items': {
      // One sheet (sheets/gear/<part>.ts) per part of the project's gear catalog (it keeps the ones already there).
      const args = ['apps/cli/cli.ts', 'gear-items', project(body.project)];
      if (body.force) args.push('--force');
      return args;
    }
    case 'new-scene': {
      if (!outfitFile) throw new Error('scene is required.');
      const args = ['apps/cli/cli.ts', 'new-scene', project(body.project), str(body.name, 'name'), '--scene', outfitFile];
      if (body.force) args.push('--force');
      return args;
    }
    case 'new-outfit-character': {
      if (!outfitFile) throw new Error('outfit is required.');
      const args = [
        'apps/cli/cli.ts', 'new-outfit-character', project(body.project), str(body.name, 'name'),
        '--from', str(body.from, 'from'), '--outfit', outfitFile,
      ];
      if (body.force) args.push('--force');
      return args;
    }
    case 'export': {
      // Subpaths are relative to sheets/: none exports the whole project, a trailing "/" exports a folder, and several
      // export in one run (one headless browser for all of them).
      const args = ['apps/cli/export.ts', project(body.project), ...exportSubpaths(body)];
      if (body.sheet === 'grid' || body.sheet === 'compact') {
        args.push(`--${body.sheet}`);
        const gap = optional(body.gap, 'gap');
        const cols = optional(body.cols, 'cols');
        if (gap) args.push(`--gap=${gap}`);
        if (cols) args.push(`--cols=${cols}`);
        if (body.both) args.push('--both');
      }
      if (body.mockup) args.push('--mockup');
      return args;
    }
    case 'example':
      // Copies examples/soulkeeper to projects/soulkeeper and exports it there. Never --force from the viewer: an existing
      // copy is the user's, and the command only exports what changed in it.
      return ['apps/cli/cli.ts', 'example'];
    default:
      throw new Error(`command must be ${CLI_COMMANDS.slice(0, -1).join(', ')} or ${CLI_COMMANDS[CLI_COMMANDS.length - 1]}.`);
  }
}

/**
 * The name in projects/ a request's command writes to, and what an export exports: the job's project and subpaths
 * (contract.ts). Call it after `cliArgs` has accepted the body. `example` brings in the sample `apps/cli/cli.ts` copies by
 * default, which lands in projects/ under its own name.
 */
export function jobTarget(body: any): { project: string; subpaths: string[] } {
  if (body.command === 'example') return { project: EXAMPLE_PROJECT, subpaths: [] };
  const project = String(body.command === 'new-project' ? body.name : body.project).trim();
  return { project, subpaths: body.command === 'export' ? exportSubpaths(body) : [] };
}

/** The project `npm run example` brings in when it names no sample (`DEFAULT_SAMPLE` in apps/cli/cli.ts). */
export const EXAMPLE_PROJECT = 'soulkeeper';
