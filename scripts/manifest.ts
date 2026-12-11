/**
 * Records what exported sheets draw, and checks an export against that record (D-10).
 *
 *   tsx scripts/manifest.ts write --set <name>=<assets dir> ... --out <file>
 *   tsx scripts/manifest.ts check --set <name>=<assets dir> ... --manifest <file> --out <file>
 *   tsx scripts/manifest.ts diff <old manifest> <new manifest> [--expect atlas-only]
 *
 * `write` hashes every sheet of each set (the decoded pixels and the normalised atlas, see apps/cli/sheet-hash.ts) and writes
 * the manifest. `check` hashes the given sets again and compares them with the committed manifest: sets it is not given
 * are carried forward unchanged. It prints "The manifest matches." and exits 0, or lists the changed, added and removed
 * sheets of each set, writes the corrected manifest to `--out` (so the manifest diff in a pull request shows which sheets
 * changed on purpose) and exits 1. The committed manifest is never written by `check`. Exit 2 is a usage or input error.
 *
 * Each changed sheet is told as `pixels` (its decoded image or its size changed), `atlas` (only its atlas JSON changed) or `both`.
 *
 * `diff` compares two manifest files, so it runs on any machine (a Mac cannot make the linux-x64 hashes, but it can compare two
 * manifests): it lists the changed, added and removed sheets of every set, with the kind of each change, and exits 0 when the
 * manifests are the same, 1 when they differ. With `--expect atlas-only` it exits 0 only when no sheet's pixels or size changed
 * and no sheet or set was added or removed: the proof that a change touched atlases and not one image (D-30).
 */

import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { manifestSchema, parseJson } from '@diorama/schema';
import { type ChangeKind, type ExportsManifest, byCodeUnit, diffSets, formatManifest, hashAssets } from '../apps/cli/sheet-hash.js';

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

/** A manifest read from a file, or exit 2 naming the problem. */
function readManifest(file: string): ExportsManifest {
  if (!existsSync(file)) fail(`${file} does not exist.`);
  const read = parseJson(readFileSync(file, 'utf8'), manifestSchema, file);
  if (!read.ok) fail(`${file} is not a version 1 manifest:\n${read.lines.join('\n')}`);
  return read.value;
}

/** Prints the changed, added and removed sheets of a set, each changed one with its kind; `cap` cuts a long list with a count. */
function printDiff(name: string, { changed, added, removed }: ReturnType<typeof diffSets>, cap: number): void {
  console.log(`Set "${name}":`);
  const show = <T>(title: string, list: T[], line: (item: T) => string) => {
    if (list.length) console.log(`${title}: ${list.length}\n${list.slice(0, cap).map(item => `  ${line(item)}`).join('\n')}${list.length > cap ? `\n  … and ${list.length - cap} more` : ''}`);
  };
  show('changed', changed, ({ key, kind }) => `${key} [${kind}]`);
  show('added', added, key => key);
  show('removed', removed, key => key);
}

/** `diff <old> <new> [--expect atlas-only]`: see the header. Always exits. */
function runDiff(args: string[]): never {
  const files: string[] = [];
  let expect: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--expect') {
      expect = args[++i];
      if (expect === undefined) fail('--expect needs a value.');
    } else if (args[i].startsWith('--')) fail(`unknown option "${args[i]}".`);
    else files.push(args[i]);
  }
  if (files.length !== 2) fail('diff takes two manifests: diff <old> <new> [--expect atlas-only].');
  if (expect !== undefined && expect !== 'atlas-only') fail(`--expect takes "atlas-only", got "${expect}".`);
  const [before, after] = [readManifest(files[0]), readManifest(files[1])];
  if (before.platform !== after.platform) {
    console.warn(`Warning: ${files[0]} was made on ${before.platform} and ${files[1]} on ${after.platform}. Chromium-rendered sheets are expected to differ between platforms, so differences below may be the platform and not the change.`);
  }
  const counts: Record<ChangeKind, number> = { pixels: 0, atlas: 0, both: 0 };
  let added = 0;
  let removed = 0;
  let differs = false;
  for (const name of [...new Set([...Object.keys(before.sets), ...Object.keys(after.sets)])].sort(byCodeUnit)) {
    const wasThere = Object.hasOwn(before.sets, name);
    const isThere = Object.hasOwn(after.sets, name);
    const diff = diffSets(before.sets[name] ?? {}, after.sets[name] ?? {});
    if (wasThere && isThere && !diff.changed.length && !diff.added.length && !diff.removed.length) continue;
    differs = true;
    if (!wasThere) console.log(`Set "${name}" is new.`);
    if (!isThere) console.log(`Set "${name}" is gone.`);
    printDiff(name, diff, Infinity);
    for (const { kind } of diff.changed) counts[kind]++;
    added += diff.added.length;
    removed += diff.removed.length;
  }
  if (!differs) {
    console.log('No sheet differs.');
    process.exit(0);
  }
  const changed = counts.pixels + counts.atlas + counts.both;
  console.log(`${changed} sheet${changed === 1 ? '' : 's'} changed: ${counts.atlas} atlas, ${counts.pixels} pixels, ${counts.both} both; ${added} added, ${removed} removed.`);
  if (expect === undefined) process.exit(1);
  const moved = counts.pixels + counts.both;
  if (moved || added || removed) {
    console.log(`Not atlas-only: ${moved} changed pixels or size, ${added} added, ${removed} removed.`);
    process.exit(1);
  }
  console.log('Atlas-only: no pixel, size, added or removed sheet changed.');
  process.exit(0);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'diff') runDiff(rest);
if (command !== 'write' && command !== 'check') fail(`unknown command "${command ?? ''}". Use write, check or diff.`);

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
  committed = readManifest(manifestFile);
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
  printDiff(name, { changed, added, removed }, 40);
}
if (!differs && !missing) {
  console.log('The manifest matches.');
  process.exit(0);
}
writeAtomic(outFile, formatManifest({ version: 1, platform, sets: { ...committed.sets, ...current } }));
console.log(`Corrected manifest written to ${resolve(outFile)}.`);
process.exit(1);
