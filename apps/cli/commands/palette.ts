/**
 * `npm run palette -- import <file> [--project <name> --write] [--json]`: a palette from a file (D-05).
 *
 *   import <file>    reads a `.hex`, `.gpl` or PNG of swatches and prints the ramps it proposes (neutrals together, colored ramps
 *                    by hue, each dark to light in OKLab) and what does not close: equal lightness inside a ramp, colors a viewer
 *                    could not tell apart, a ramp shorter than 2 or longer than 9. `--json` prints the same as data
 *                    (`paletteImportSchema`). Nothing is written, and no color is ever added, dropped or changed.
 *   --project --write  puts the proposal in that project's `style.lock.json` as its palette, recording `palette.source` with
 *                    `licence: 'user-supplied'`. It refuses, naming the token and the files, when code of the project still
 *                    reads a token the new palette would remove (D-07).
 *
 * `applyPalette` is the same step for `new-project --palette`.
 */

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import pc from 'picocolors';
import { hexToOklab } from '@diorama/core';
import { paletteImportSchema, parseStyleLock, validateStyleLock, formatIssues, type PaletteImport, type StyleLock } from '@diorama/schema';
import { parseGplPalette, parseHexPalette, proposeRamps, swatchesFromPng, tokensOfProposal } from '../palette-import.js';
import { findProject, missingProject, walkFiles } from '../project.js';
import { STYLE_LOCK_FILE, formatStyleLock } from './style-lock.js';

/** A palette file bigger than this is not a palette: a swatch PNG is a few kilobytes. */
const MAX_FILE_BYTES = 8 * 1024 * 1024;

/** Throws an Error whose message is the whole report (the dispatcher prints it as `Error: ...` and exits 1). */
function refuse(message: string, hint?: string): never {
  throw new Error(hint ? `${message}\n${hint}` : message);
}

/** The colors of a palette file, by its extension. Throws an Error that names the file and says what is wrong. */
export function readPaletteFile(file: string): string[] {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path) || !statSync(path).isFile()) refuse(`${file} is not a file.`, 'A palette is a .hex, .gpl or PNG file.');
  if (statSync(path).size > MAX_FILE_BYTES) refuse(`${file} is bigger than ${MAX_FILE_BYTES / (1024 * 1024)} MB: that is not a palette.`);
  const kind = extname(path).toLowerCase();
  try {
    if (kind === '.hex') return parseHexPalette(readFileSync(path, 'utf8'));
    if (kind === '.gpl') return parseGplPalette(readFileSync(path, 'utf8'));
    if (kind === '.png') return swatchesFromPng(readFileSync(path));
  } catch (error) {
    refuse(`${file}: ${(error as Error).message}`);
  }
  return refuse(`${file}: a palette is a .hex, .gpl or PNG file, not "${kind || 'a file with no extension'}".`);
}

/** The source recorded for a palette the user brought: the file's name (never its folder), no author to credit. */
export function userSource(file: string): NonNullable<StyleLock['palette']['source']> {
  return { name: basename(file, extname(file)), author: 'user-supplied', url: `file:${basename(file)}`, licence: 'user-supplied', accessed: new Date().toISOString().slice(0, 10) };
}

/**
 * The lock with its palette replaced by `palette`. The outline keeps its token when the new palette has it and otherwise takes the
 * darkest color; highlights the new palette does not have are dropped; a pixel lock keeps as many colors as the palette has.
 * Throws an Error when the result does not fit the schema.
 */
export function applyPalette(lock: StyleLock, palette: StyleLock['palette']): StyleLock {
  const names = Object.keys(palette.tokens);
  if (names.length === 0) refuse('the palette has no colors.');
  const darkest = names.reduce((a, b) => (hexToOklab(palette.tokens[b]).L < hexToOklab(palette.tokens[a]).L ? b : a));
  const keep = lock.outline.token !== undefined && names.includes(lock.outline.token);
  const outline = lock.outline.mode === 'single' ? { mode: 'single' as const, token: keep ? lock.outline.token : darkest } : { mode: lock.outline.mode, ...(keep ? { token: lock.outline.token } : {}) };
  const next: StyleLock = {
    ...lock,
    palette: { ...palette, highlights: palette.highlights.filter((token) => names.includes(token)) },
    outline,
    ...(lock.pixel ? { pixel: { ...lock.pixel, colors: names.length } } : {}),
  };
  const checked = validateStyleLock(next);
  if (!checked.ok) refuse(`the palette does not fit the lock:\n${formatIssues(STYLE_LOCK_FILE, checked.issues).join('\n')}`);
  return next;
}

/** The lock with an imported proposal as its palette: tokens `<ramp>.<step>`, `source` saying it came from the user. */
export function applyImport(lock: StyleLock, proposal: PaletteImport, file: string): StyleLock {
  const { tokens, ramps } = tokensOfProposal(proposal);
  return applyPalette(lock, { source: userSource(file), tokens, ramps, highlights: [] });
}

/** The files of a project's code that still read each of the tokens, by name: quoted or after a dot (`PALETTES.skin`). */
function readersOf(projectDir: string, names: string[]): Map<string, string[]> {
  const readers = new Map<string, string[]>();
  if (names.length === 0) return readers;
  const files = ['src', 'sheets', 'game'].flatMap((folder) => walkFiles(join(projectDir, folder)).filter((file) => /\.(ts|tsx|js|jsx|mjs|json|html)$/.test(file)).map((file) => `${folder}/${file}`));
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const file of files) {
    const text = readFileSync(join(projectDir, file), 'utf8');
    for (const name of names) {
      if (new RegExp(`['"\`]${escape(name)}['"\`]|\\.${escape(name)}(?![\\w$])`).test(text)) readers.set(name, [...(readers.get(name) ?? []), file]);
    }
  }
  return readers;
}

/** What the proposal says, as text: the ramps by the token names they would get, then each note. */
function report(proposal: PaletteImport): void {
  const { ramps } = tokensOfProposal(proposal);
  console.log(`${proposal.colors.length} colors in ${proposal.ramps.length} ramp${proposal.ramps.length === 1 ? '' : 's'}, dark to light:`);
  for (const ramp of proposal.ramps) console.log(`  ${pc.bold(ramp.name.padEnd(10))}${ramps[ramp.name].map((token, i) => `${token} ${ramp.tokens[i]}`).join('  ')}`);
  if (proposal.notes.length === 0) {
    console.log('Nothing to flag: every ramp gets lighter at each step, no two colors look alike, and each ramp has 2 to 9 colors.');
    return;
  }
  console.log(pc.yellow(`${proposal.notes.length} note${proposal.notes.length === 1 ? '' : 's'}:`));
  for (const note of proposal.notes) console.log(`  ${pc.yellow(note.kind.padEnd(15))}${note.detail}`);
}

export async function runPalette(positionals: string[], flags: Record<string, string | true>): Promise<void> {
  const [action, file] = positionals;
  if (action !== 'import') refuse('say what to do with a palette: import.', 'npm run palette -- import <file> [--project <name> --write] [--json]');
  if (!file) refuse('a palette file is required.', 'npm run palette -- import <file>  (a .hex, .gpl or PNG of swatches)');
  if (flags['write'] && typeof flags['project'] !== 'string') refuse('--write needs the project whose lock it writes: --project <name>.', `npm run palette -- import ${file} --project <name> --write`);
  if (flags['project'] !== undefined && !flags['write']) refuse('--project only says where --write goes; add --write to put the palette in that project\'s lock, or leave both out to read the proposal.');

  const proposal = proposeRamps(readPaletteFile(file));
  const checked = paletteImportSchema.safeParse(proposal);
  if (!checked.success) refuse('the proposal does not fit its schema (a bug in the importer).');

  if (!flags['write']) {
    if (flags['json']) process.stdout.write(`${JSON.stringify(proposal, null, 2)}\n`);
    else {
      report(proposal);
      console.log('Nothing was written. To make it the palette of a project: npm run palette -- import ' + file + ' --project <name> --write');
    }
    return;
  }

  const root = resolve(process.cwd());
  const name = String(flags['project']);
  const ref = findProject(name, root);
  if (!ref) {
    const { message, hint } = missingProject(name, root);
    refuse(message, hint);
  }
  const lockPath = join(ref.dir, STYLE_LOCK_FILE);
  if (!existsSync(lockPath)) refuse(`${ref.rel} has no ${STYLE_LOCK_FILE}.`, `Start it from a preset: npm run new-project -- <name> --direction pixel`);
  const parsed = parseStyleLock(readFileSync(lockPath, 'utf8'), `${ref.rel}/${STYLE_LOCK_FILE}`);
  if (!parsed.ok) refuse(parsed.lines.join('\n'));

  const next = applyImport(parsed.value, proposal, file);
  const removed = Object.keys(parsed.value.palette.tokens).filter((token) => !(token in next.palette.tokens));
  const readers = readersOf(ref.dir, removed);
  if (readers.size > 0) {
    const lines = [...readers].map(([token, files]) => `  ${token}: ${files.join(', ')}`);
    refuse(`the palette would remove ${readers.size === 1 ? 'a token' : 'tokens'} the project still reads:\n${lines.join('\n')}`, 'Change that code to read tokens the new palette keeps, then import again. Nothing was written.');
  }
  writeFileSync(lockPath, formatStyleLock(next));
  if (flags['json']) {
    process.stdout.write(`${JSON.stringify(proposal, null, 2)}\n`);
    return;
  }
  report(proposal);
  console.log(pc.green(`${ref.rel}/${STYLE_LOCK_FILE}: ${Object.keys(next.palette.tokens).length} tokens in ${Object.keys(next.palette.ramps).length} ramps, source ${next.palette.source?.name} (${next.palette.source?.licence}).`));
  const outlineColor = (lock: StyleLock) => (lock.outline.token === undefined ? undefined : lock.palette.tokens[lock.outline.token]);
  if (next.outline.token !== undefined && (next.outline.token !== parsed.value.outline.token || outlineColor(next) !== outlineColor(parsed.value))) {
    console.log(`  The outline is now ${next.outline.token} ${outlineColor(next)}${next.outline.token !== parsed.value.outline.token ? ', the darkest color' : ' (the token it already named)'}.`);
  }
}
