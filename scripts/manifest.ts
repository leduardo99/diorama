/**
 * Records what exported sheets draw, and checks an export against that record (D-10).
 *
 *   tsx scripts/manifest.ts write --set <name>=<assets dir> ... --out <file>
 *   tsx scripts/manifest.ts check --set <name>=<assets dir> ... --manifest <file> --out <file>
 *
 * `write` hashes every sheet of each set (the decoded pixels and the normalised atlas, see tools/sheet-hash.ts) and writes
 * the manifest. `check` hashes the given sets again and compares them with the committed manifest: sets it is not given
 * are carried forward unchanged. It prints "The manifest matches." and exits 0, or lists the changed, added and removed
 * sheets of each set, writes the corrected manifest to `--out` (so the manifest diff in a pull request shows which sheets
 * changed on purpose) and exits 1. The committed manifest is never written by `check`. Exit 2 is a usage or input error.
 */

import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type ExportsManifest, diffSets, formatManifest, hashAssets } from '../tools/sheet-hash.js';

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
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
  current[name] = hashAssets(dir);
}
const platform = `${process.platform}-${process.arch}`;

if (command === 'write') {
  writeFileSync(outFile, formatManifest({ version: 1, platform, sets: current }));
  console.log(`Wrote ${Object.keys(current).length} set(s) to ${outFile}.`);
  process.exit(0);
}

if (!manifestFile) fail('--manifest <file> is required for check.');
const committed: ExportsManifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
let differs = false;
for (const [name, sheets] of Object.entries(current)) {
  const { changed, added, removed } = diffSets(committed.sets[name] ?? {}, sheets);
  if (!changed.length && !added.length && !removed.length) continue;
  differs = true;
  console.log(`Set "${name}":`);
  for (const [title, list] of [['changed', changed], ['added', added], ['removed', removed]] as const) {
    if (list.length) console.log(`${title}: ${list.length}\n${list.map(key => `  ${key}`).join('\n')}`);
  }
}
if (!differs) {
  console.log('The manifest matches.');
  process.exit(0);
}
writeFileSync(outFile, formatManifest({ version: 1, platform, sets: { ...committed.sets, ...current } }));
console.log(`Corrected manifest written to ${resolve(outFile)}.`);
process.exit(1);
