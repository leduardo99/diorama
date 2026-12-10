/**
 * Records what exported sheets draw, and checks an export against that record (D-10).
 *
 *   tsx scripts/manifest.ts write --set <name>=<assets dir> ... --out <file>
 *   tsx scripts/manifest.ts check --set <name>=<assets dir> ... --manifest <file> --out <file>
 *
 * `write` hashes every sheet of each set (the decoded pixels and the normalised atlas, see apps/cli/sheet-hash.ts) and writes
 * the manifest. `check` hashes the given sets again and compares them with the committed manifest: sets it is not given
 * are carried forward unchanged. It prints "The manifest matches." and exits 0, or lists the changed, added and removed
 * sheets of each set, writes the corrected manifest to `--out` (so the manifest diff in a pull request shows which sheets
 * changed on purpose) and exits 1. The committed manifest is never written by `check`. Exit 2 is a usage or input error.
 */

import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type ExportsManifest, diffSets, formatManifest, hashAssets } from '../apps/cli/sheet-hash.js';

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
}

/** Writes `<file>.tmp` and renames it into place, so an interrupted run leaves no file or a whole one, never half of one. */
function writeAtomic(file: string, text: string): void {
  const temporary = `${file}.tmp`;
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    fail(`cannot write ${file}: ${(error as Error).message}`);
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command !== 'write' && command !== 'check') fail(`unknown command "${command ?? ''}". Use write or check.`);

const sets: Record<string, string> = {};
let manifestFile: string | undefined;
let outFile: string | undefined;
for (let i = 0; i < rest.length; i += 2) {
  const option = rest[i];
  const value = rest[i + 1];
  if (value === undefined) fail(`${option} needs a value.`);
  if (option === '--set') {
    const at = value.indexOf('=');
    if (at < 1) fail(`--set takes <name>=<assets dir>, got "${value}".`);
    sets[value.slice(0, at)] = value.slice(at + 1);
  } else if (option === '--manifest') manifestFile = value;
  else if (option === '--out') outFile = value;
  else fail(`unknown option "${option}".`);
}
if (!outFile) fail('--out <file> is required.');
if (!Object.keys(sets).length) fail('give at least one --set <name>=<assets dir>.');

const current: ExportsManifest['sets'] = {};
for (const [name, dir] of Object.entries(sets)) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) fail(`${dir} is not a folder (set "${name}").`);
  try {
    current[name] = hashAssets(dir);
  } catch (error) {
    fail((error as Error).message);
  }
  if (!Object.keys(current[name]).length) fail(`no PNG under ${dir} (set "${name}"): an empty set would always pass.`);
}
const platform = `${process.platform}-${process.arch}`;

if (command === 'write') {
  writeAtomic(outFile, formatManifest({ version: 1, platform, sets: current }));
  console.log(`Wrote ${Object.keys(current).length} set(s) to ${outFile}.`);
  process.exit(0);
}

if (!manifestFile) fail('--manifest <file> is required for check.');
if (resolve(manifestFile) === resolve(outFile)) fail('--out must not be the --manifest file: check never writes the committed manifest.');
let committed: ExportsManifest = { version: 1, platform, sets: {} };
let missing = false;
if (existsSync(manifestFile)) {
  try {
    committed = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch (error) {
    fail(`${manifestFile}: ${(error as Error).message}`);
  }
  if (committed?.version !== 1 || typeof committed.sets !== 'object' || !committed.sets) fail(`${manifestFile} is not a version 1 manifest.`);
  if (committed.platform !== platform) {
    console.warn(`Warning: ${manifestFile} was made on ${committed.platform} and this is ${platform}. Chromium-rendered sheets are expected to differ here, so differences below may be the platform and not the change.`);
  }
} else {
  missing = true;
  console.log(`No committed manifest was found at ${manifestFile}: every sheet below is new.`);
}
let differs = false;
for (const [name, sheets] of Object.entries(current)) {
  const { changed, added, removed } = diffSets(committed.sets[name] ?? {}, sheets);
  if (!changed.length && !added.length && !removed.length) continue;
  differs = true;
  console.log(`Set "${name}":`);
  for (const [title, list] of [['changed', changed], ['added', added], ['removed', removed]] as const) {
    if (list.length) console.log(`${title}: ${list.length}\n${list.slice(0, 40).map(key => `  ${key}`).join('\n')}${list.length > 40 ? `\n  … and ${list.length - 40} more` : ''}`);
  }
}
if (!differs && !missing) {
  console.log('The manifest matches.');
  process.exit(0);
}
writeAtomic(outFile, formatManifest({ version: 1, platform, sets: { ...committed.sets, ...current } }));
console.log(`Corrected manifest written to ${resolve(outFile)}.`);
process.exit(1);
