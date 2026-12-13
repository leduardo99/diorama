/**
 * Proves that trimming a project's sheets left the kept ones as they were and lost no kind of coverage (D-01, SKL-03).
 *
 *   tsx scripts/trim-proof.ts --save <file> [--project <path>]    hash the exported sheets and list their coverage classes
 *   tsx scripts/trim-proof.ts --check <file> [--project <path>]   compare the exported sheets with what --save wrote
 *
 * Neither exports anything: run `npm run export -- <project>` first, before the trim to save and after it to check. The
 * project defaults to the sample, examples/soulkeeper. A sheet is judged on its decoded RGBA pixels and its canonical atlas
 * JSON (apps/cli/sheet-hash.ts), never on PNG bytes or file names. `--check` exits 1 when a sheet it still finds is new or
 * differs from the saved one, when a coverage class of the saved export is gone, or when a folder of the project's
 * `sheets/` that had sheets has none left; otherwise it prints the success line and exits 0. Exit 2 is a usage error.
 *
 * A coverage class is `folder|role|kind|clipKind|facings|skeleton|manifest|sockets|events|states`, built from an atlas:
 * the first path segment, `meta.data.role`, `meta.data.kind` (the effect's kind for an effect), the clip kind, the number
 * of distinct directions among the frames, the skeleton id, then yes/no for a character manifest, sockets, events and
 * states. A missing field is `-`.
 */

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseJson, trimProofSchema } from '@diorama/schema';
import { readAtlasFile } from '../apps/cli/atlas-file.js';
import { hashAssets, type SheetHash } from '../apps/cli/sheet-hash.js';
import { findProject } from '../apps/cli/project.js';

interface Saved {
  sheets: Record<string, SheetHash>;
  classes: string[];
}

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
}

const args = process.argv.slice(2);
let mode: 'save' | 'check' | undefined;
let file: string | undefined;
let projectArg = 'examples/soulkeeper';
for (let i = 0; i < args.length; i += 2) {
  const option = args[i];
  const value = args[i + 1];
  if (value === undefined) fail(`${option} needs a value.`);
  if (option === '--save' || option === '--check') {
    if (mode) fail('give --save or --check, not both.');
    mode = option === '--save' ? 'save' : 'check';
    file = value;
  } else if (option === '--project') projectArg = value;
  else fail(`unknown option "${option}". Usage: --save <file> | --check <file> [--project <path>]`);
}
if (!mode || !file) fail('give --save <file> or --check <file>.');

const named = findProject(projectArg);
const projectDir = named ? named.dir : resolve(projectArg);
const assets = join(projectDir, 'assets');
if (!existsSync(assets) || !statSync(assets).isDirectory()) fail(`${assets} does not exist: export the project first (npm run export -- <project>).`);

const yesNo = (value: unknown): string => (value === undefined || value === null || (Array.isArray(value) && !value.length) ? 'no' : 'yes');
const dash = (value: unknown): string => (value === undefined || value === null || value === '' ? '-' : String(value));

/** The coverage class of one sheet, from its atlas; a sheet with no atlas keeps only its folder. */
function classOf(key: string): string {
  const folder = key.split('/')[0];
  const atlasPath = join(assets, `${key}.json`);
  if (!existsSync(atlasPath)) return [folder, '-', '-', '-', 0, '-', 'no', 'no', 'no', 'no'].join('|');
  const read = readAtlasFile(atlasPath);
  if (!read.ok) fail(read.lines.join('\n'));
  const atlas = read.atlas;
  // The classes only describe the sheet by a few fields, whichever role it is of: read them loosely.
  const data: Record<string, any> = atlas.meta.data ?? {};
  const frames: { direction?: string }[] = Array.isArray(atlas.frames) ? atlas.frames : Object.values(atlas.frames ?? {});
  const facings = new Set(frames.map(frame => frame.direction).filter(Boolean)).size;
  return [
    folder,
    dash(data.role),
    dash(data.kind ?? data.effect?.kind),
    dash(data.clipKind),
    facings,
    dash(data.skeleton),
    yesNo(data.character),
    yesNo(data.sockets),
    yesNo(data.events),
    yesNo(data.states ?? data.stateSheets),
  ].join('|');
}

/** True when any `.ts` file sits under `dir`. */
function hasSheetSource(dir: string): boolean {
  if (!existsSync(dir)) return false;
  return readdirSync(dir, { withFileTypes: true }).some(entry => (entry.isDirectory() ? hasSheetSource(join(dir, entry.name)) : /\.ts$/.test(entry.name)));
}

let sheets: Record<string, SheetHash>;
try {
  sheets = hashAssets(assets);
} catch (error) {
  fail((error as Error).message);
}
const keys = Object.keys(sheets);
if (!keys.length) fail(`no PNG under ${assets}: an empty export would always pass.`);
const classes = [...new Set(keys.map(classOf))].sort();

if (mode === 'save') {
  writeFileSync(file, `${JSON.stringify({ sheets, classes } satisfies Saved, null, 1)}\n`);
  console.log(`Saved ${keys.length} sheets and ${classes.length} coverage classes to ${file}.`);
  process.exit(0);
}

if (!existsSync(file)) fail(`${file} does not exist: run --save before the trim.`);
const proof = parseJson(readFileSync(file, 'utf8'), trimProofSchema, file);
if (!proof.ok) fail(proof.lines.join('\n'));
const saved: Saved = proof.value;

const problems: string[] = [];
const added = keys.filter(key => !Object.hasOwn(saved.sheets, key));
if (added.length) problems.push(`Not in the saved export (${added.length}):\n${added.map(key => `  ${key}`).join('\n')}`);
const changed = keys.filter(key => {
  const before = Object.hasOwn(saved.sheets, key) ? saved.sheets[key] : undefined;
  return before && (before.pixels !== sheets[key].pixels || before.atlas !== sheets[key].atlas || before.size !== sheets[key].size);
});
if (changed.length) problems.push(`Changed since the saved export (${changed.length}):\n${changed.map(key => `  ${key}`).join('\n')}`);
const now = new Set(classes);
const lost = saved.classes.filter(c => !now.has(c));
if (lost.length) problems.push(`Coverage classes lost (${lost.length}):\n${lost.map(c => `  ${c}`).join('\n')}`);
const folders = [...new Set(Object.keys(saved.sheets).map(key => key.split('/')[0]))].sort();
const empty = folders.filter(folder => !keys.some(key => key.startsWith(`${folder}/`)) || !hasSheetSource(join(projectDir, 'sheets', folder)));
if (empty.length) problems.push(`Folders left with no sheet (${empty.length}):\n${empty.map(folder => `  ${folder}`).join('\n')}`);

if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
console.log(`The kept sheets are unchanged and every coverage class remains (${keys.length} sheets, ${classes.length} classes).`);
