/**
 * Records what exported sheets draw, and checks an export against that record (D-10).
 *
 *   tsx scripts/manifest.ts write --set <name>=<assets dir> ... --out <file>
 *   tsx scripts/manifest.ts check --set <name>=<assets dir> ... --manifest <file> --out <file>
 *   tsx scripts/manifest.ts diff <old manifest> <new manifest> [--expect atlas-only]
 *   tsx scripts/manifest.ts drop <set>... --manifest <file> --out <file>
 *
 * `write` hashes every sheet of each set (the decoded pixels and the normalised atlas, see apps/cli/sheet-hash.ts) and writes
 * the manifest. `check` hashes the given sets again and compares them with the committed manifest: sets it is not given
 * are carried forward unchanged. It prints "The manifest matches." and exits 0, or lists the changed, added and removed
 * sheets of each set, writes the corrected manifest to `--out` (so the manifest diff in a pull request shows which sheets
 * changed on purpose) and exits 1. The committed manifest is never written by `check`. Exit 2 is a usage or input error.
 *
 * Each changed sheet is told as `pixels` (its decoded image or its size changed), `atlas` (only its atlas JSON changed) or `both`.
 *
 * The manifest is version 2 (D-42): each set has its `sheets` and, optionally, a `platform`. A set whose sheets are all 8-bit
 * indexed PNGs (only the pixel backend writes those, with no browser) is recorded as `any`: its pixels and atlases are the same on
 * every machine, so it may be checked anywhere. A set without a platform is Chromium's and is comparable only on the manifest's own
 * platform: checking it on another machine exits 2 with a message instead of listing differences that are only the platform.
 * A version 1 file is still read: it converts in memory, every hash as it was, and the next `write` or corrected `--out` is version 2.
 *
 * `diff` compares two manifest files, so it runs on any machine (a Mac cannot make the linux-x64 hashes, but it can compare two
 * manifests): it lists the changed, added and removed sheets of every set, with the kind of each change, and exits 0 when the
 * manifests are the same, 1 when they differ. With `--expect atlas-only` it exits 0 only when no sheet's pixels or size changed
 * and no sheet or set was added or removed: the proof that a change touched atlases and not one image (D-30).
 *
 * `drop` writes the manifest without the named sets, every other byte the same (version, platform and the other sets as they were),
 * for a change that removes an exported set on purpose. It hashes nothing, so it runs on any machine, and `diff` then proves what it
 * did: the named sets are gone and no other sheet changed. A set the manifest does not hold, or an `--out` that is the `--manifest`
 * file, is exit 2.
 */

import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { manifestSchema, parseJson } from '@diorama/schema';
import { ANY_PLATFORM, type ChangeKind, type ExportsManifest, type ManifestSet, byCodeUnit, diffSets, formatManifest, hashAssets, platformOfAssets, toManifest } from '../apps/cli/sheet-hash.js';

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
  if (!read.ok) fail(`${file} is not a version 1 or 2 manifest:\n${read.lines.join('\n')}`);
  return toManifest(read.value);
}

/** Prints the changed, added and removed sheets of a set, each changed one with its kind; `cap` cuts a long list with a count. */
function printDiff(name: string, { changed, added, removed }: ReturnType<typeof diffSets>, cap: number, platform?: string): void {
  console.log(`Set "${name}"${platform !== undefined ? ` (platform ${platform})` : ''}:`);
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
  let platforms = 0;
  let differs = false;
  for (const name of [...new Set([...Object.keys(before.sets), ...Object.keys(after.sets)])].sort(byCodeUnit)) {
    const wasThere = Object.hasOwn(before.sets, name);
    const isThere = Object.hasOwn(after.sets, name);
    const diff = diffSets(before.sets[name]?.sheets ?? {}, after.sets[name]?.sheets ?? {});
    const moved = wasThere && isThere && before.sets[name].platform !== after.sets[name].platform;
    if (wasThere && isThere && !moved && !diff.changed.length && !diff.added.length && !diff.removed.length) continue;
    differs = true;
    if (!wasThere) console.log(`Set "${name}" is new${after.sets[name]?.platform !== undefined ? ` (platform ${after.sets[name].platform})` : ''}.`);
    if (!isThere) console.log(`Set "${name}" is gone.`);
    if (moved) {
      platforms++;
      console.log(`Set "${name}": platform ${before.sets[name].platform ?? 'of the manifest'} -> ${after.sets[name].platform ?? 'of the manifest'}.`);
    }
    printDiff(name, diff, Infinity, wasThere && isThere ? undefined : after.sets[name]?.platform);
    for (const { kind } of diff.changed) counts[kind]++;
    added += diff.added.length;
    removed += diff.removed.length;
  }
  if (!differs) {
    console.log('No sheet differs.');
    process.exit(0);
  }
  const changed = counts.pixels + counts.atlas + counts.both;
  console.log(`${changed} sheet${changed === 1 ? '' : 's'} changed: ${counts.atlas} atlas, ${counts.pixels} pixels, ${counts.both} both; ${added} added, ${removed} removed${platforms ? `; ${platforms} platform change${platforms === 1 ? '' : 's'}` : ''}.`);
  if (expect === undefined) process.exit(1);
  const moved = counts.pixels + counts.both;
  if (moved || added || removed || platforms) {
    console.log(`Not atlas-only: ${moved} changed pixels or size, ${added} added, ${removed} removed, ${platforms} platform changes.`);
    process.exit(1);
  }
  console.log('Atlas-only: no pixel, size, added or removed sheet changed.');
  process.exit(0);
}

/** `drop <set>... --manifest <file> --out <file>`: see the header. Always exits. */
function runDrop(args: string[]): never {
  const names: string[] = [];
  let from: string | undefined;
  let to: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--manifest' || args[i] === '--out') {
      const value = args[++i];
      if (value === undefined) fail(`${args[i - 1]} needs a value.`);
      if (args[i - 1] === '--manifest') from = value;
      else to = value;
    } else if (args[i].startsWith('--')) fail(`unknown option "${args[i]}".`);
    else names.push(args[i]);
  }
  if (!names.length) fail('drop takes the sets to remove: drop <set>... --manifest <file> --out <file>.');
  if (!from) fail('--manifest <file> is required for drop.');
  if (!to) fail('--out <file> is required.');
  if (resolve(from) === resolve(to)) fail('--out must not be the --manifest file: drop never writes the manifest it reads.');
  const manifest = readManifest(from);
  const kept: ExportsManifest['sets'] = { ...manifest.sets };
  for (const name of names) {
    if (!Object.hasOwn(manifest.sets, name)) fail(`the manifest ${from} has no set "${name}" (it holds ${Object.keys(manifest.sets).sort(byCodeUnit).join(', ') || 'none'}).`);
    delete kept[name];
  }
  writeAtomic(to, formatManifest({ ...manifest, sets: kept }));
  for (const name of [...new Set(names)]) {
    const count = Object.keys(manifest.sets[name].sheets).length;
    console.log(`Dropped set "${name}" (${count} sheet${count === 1 ? '' : 's'}).`);
  }
  console.log(`Wrote ${Object.keys(kept).length} set(s) to ${to}.`);
  process.exit(0);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'diff') runDiff(rest);
if (command === 'drop') runDrop(rest);
if (command !== 'write' && command !== 'check') fail(`unknown command "${command ?? ''}". Use write, check, diff or drop.`);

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
    const where = platformOfAssets(dir);
    current[name] = { ...(where !== undefined ? { platform: where } : {}), sheets: hashAssets(dir) };
  } catch (error) {
    fail((error as Error).message);
  }
  if (!Object.keys(current[name].sheets).length) fail(`no PNG under ${dir} (set "${name}"): an empty set would always pass.`);
}
const platform = `${process.platform}-${process.arch}`;

if (command === 'write') {
  writeAtomic(outFile, formatManifest({ version: 2, platform, sets: current }));
  console.log(`Wrote ${Object.keys(current).length} set(s) to ${outFile}.`);
  process.exit(0);
}

if (!manifestFile) fail('--manifest <file> is required for check.');
if (resolve(manifestFile) === resolve(outFile)) fail('--out must not be the --manifest file: check never writes the committed manifest.');
let committed: ExportsManifest = { version: 2, platform, sets: {} };
let missing = false;
if (existsSync(manifestFile)) {
  committed = readManifest(manifestFile);
} else {
  missing = true;
  console.log(`No committed manifest was found at ${manifestFile}: every sheet below is new.`);
}
// A set that records no platform is comparable only on the manifest's own (D-42): elsewhere its differences would be the platform's.
for (const [name, set] of Object.entries(current)) {
  const where = committed.sets[name] ? committed.sets[name].platform ?? committed.platform : set.platform ?? committed.platform;
  if (where !== ANY_PLATFORM && where !== platform) {
    fail(`set "${name}" is compared on ${where} and this machine is ${platform}: a Chromium-rendered set differs between platforms, so check it where the manifest was made (CI, linux-x64). Only a set recorded with platform "${ANY_PLATFORM}" (a pixel set, drawn with no browser) is checked anywhere.`);
  }
}
let differs = false;
for (const [name, set] of Object.entries(current)) {
  const recorded: ManifestSet | undefined = committed.sets[name];
  const { changed, added, removed } = diffSets(recorded?.sheets ?? {}, set.sheets);
  const moved = recorded !== undefined && recorded.platform !== set.platform;
  if (moved) console.log(`Set "${name}": platform ${recorded.platform ?? 'of the manifest'} -> ${set.platform ?? 'of the manifest'}.`);
  if (!moved && !changed.length && !added.length && !removed.length) continue;
  differs = true;
  printDiff(name, { changed, added, removed }, 40, recorded ? undefined : set.platform);
}
if (!differs && !missing) {
  console.log('The manifest matches.');
  process.exit(0);
}
writeAtomic(outFile, formatManifest({ version: 2, platform: missing ? platform : committed.platform, sets: { ...committed.sets, ...current } }));
console.log(`Corrected manifest written to ${resolve(outFile)}.`);
process.exit(1);
