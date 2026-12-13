/**
 * Diorama - runs the test suites.
 *
 *   npm test                  every suite: engine, docs, runtime, server, viewer, phaser, cli
 *   npm run test:engine       one suite (engine | docs | runtime | server | viewer | phaser | cli)
 *   npx tsx tests/run.ts engine docs
 *   npm test -- --shard 2/4   the second of four slices of every test file (CI runs the four side by side)
 *   npm test -- --write-timings   also writes this run's time of each file into tests/timings.json
 *   npm test -- --shard 2/4 --list   prints the files a run would take, and runs none
 *
 * A suite is a folder of tests/ and its tests are the `*.test.ts` files inside it (any depth), run one
 * after another, each in its own process from the repository root. A failing file does not stop the
 * run: every file runs, then the summary says which passed and which failed, and the exit code is 1 if
 * any failed. A file at the top of tests/ (outside a suite folder) is reported as an error, so a new
 * test cannot be forgotten by `npm test`.
 *
 * `--shard i/n` runs slice i of n (1 <= i <= n) of the files the suites select, so n machines together run
 * every file exactly once. The slices are balanced by the seconds each file took, recorded in
 * tests/timings.json: the slowest file goes first into the slice with the least time so far. A file the
 * record does not know yet counts as DEFAULT_SECONDS. The record only balances the slices, it never picks
 * which files run. The committed record holds CI's seconds, copied from the summaries of the CI shards when
 * the slices drift apart (a runner's disk is thrown away, so `--write-timings` there writes nothing that
 * lasts). `--write-timings` records the seconds of the machine it runs on: on a full run it rebalances the
 * slices well enough, but they are not CI's. Inside a slice the files keep the suites' order.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const ROOT = resolve('.');
const TESTS = resolve('tests');
const TIMINGS = join(TESTS, 'timings.json');
/** The weight of a test file that tests/timings.json does not list yet. */
const DEFAULT_SECONDS = 5;
/** Run order: the cheap, pure suites first, the ones that start Chromium (phaser) and write projects (cli) last. */
const SUITES = ['engine', 'docs', 'runtime', 'server', 'viewer', 'phaser', 'cli'] as const;

function testFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...testFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

function usage(message: string): never {
  console.error(`${message}\nUsage: tsx tests/run.ts [suite ...] [--shard i/n] [--write-timings] [--list]. Suites: ${SUITES.join(', ')}.`);
  process.exit(2);
}

const args = process.argv.slice(2);
let shard: { index: number; count: number } | undefined;
let writeTimings = false;
let listOnly = false;
const requested: string[] = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--write-timings') writeTimings = true;
  else if (arg === '--list') listOnly = true;
  else if (arg === '--shard' || arg.startsWith('--shard=')) {
    const value = arg === '--shard' ? args[++i] : arg.slice('--shard='.length);
    const match = /^(\d+)\/(\d+)$/.exec(value ?? '');
    const index = Number(match?.[1]);
    const count = Number(match?.[2]);
    if (!match || count < 1 || index < 1 || index > count) usage(`--shard takes i/n with 1 <= i <= n, such as 2/4 (got ${value ?? 'nothing'}).`);
    shard = { index, count };
  } else if (arg.startsWith('-')) usage(`Unknown option ${arg}.`);
  else requested.push(arg);
}
const unknown = requested.filter(name => !(SUITES as readonly string[]).includes(name));
if (unknown.length) usage(`Unknown suite ${unknown.join(', ')}.`);
const suites = requested.length ? SUITES.filter(name => requested.includes(name)) : [...SUITES];

// Tests outside a suite folder would never run: fail loudly instead.
const stray = existsSync(TESTS)
  ? readdirSync(TESTS).filter(name => name.endsWith('.test.ts'))
  : [];
if (stray.length && !requested.length) {
  console.error(`Test files outside a suite folder (move them into tests/${SUITES.join('/, tests/')}/): ${stray.map(f => `tests/${f}`).join(', ')}`);
}

const toRel = (file: string) => relative(ROOT, file).split(sep).join('/');
const recorded: Record<string, number> = existsSync(TIMINGS) ? JSON.parse(readFileSync(TIMINGS, 'utf8')) : {};

/** Every selected file, in run order, grouped by suite. */
const plan = suites.map(suite => {
  const dir = join(TESTS, suite);
  return { suite, files: (existsSync(dir) ? testFiles(dir) : []).map(toRel) };
});

if (shard) {
  // Longest first into the lightest slice: the slices end within one file's time of each other.
  const all = plan.flatMap(p => p.files);
  const weight = (file: string) => recorded[file] ?? DEFAULT_SECONDS;
  const loads = Array.from({ length: shard.count }, () => 0);
  const mine = new Set<string>();
  for (const file of [...all].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const lightest = loads.indexOf(Math.min(...loads));
    loads[lightest] += weight(file);
    if (lightest === shard.index - 1) mine.add(file);
  }
  for (const p of plan) p.files = p.files.filter(file => mine.has(file));
  console.log(`Shard ${shard.index}/${shard.count}: ${mine.size} of ${all.length} test files, about ${Math.round(loads[shard.index - 1])} s by tests/timings.json (the ${shard.count} slices: ${loads.map(s => Math.round(s)).join(', ')} s).`);
}

if (listOnly) {
  for (const { files } of plan) for (const file of files) console.log(file);
  process.exit(0);
}

interface Outcome {
  file: string;
  ok: boolean;
  seconds: number;
}
const outcomes: Outcome[] = [];

for (const { suite, files } of plan) {
  if (!files.length) {
    if (!shard) console.log(`\n(no tests in tests/${suite}/)`);
    continue;
  }
  for (const rel of files) {
    console.log(`\n=== ${rel} ===`);
    const started = Date.now();
    // `--import tsx` loads TypeScript the way the `tsx` command does, without a second process.
    const result = spawnSync(process.execPath, ['--import', 'tsx', rel], { cwd: ROOT, stdio: 'inherit' });
    outcomes.push({ file: rel, ok: result.status === 0, seconds: (Date.now() - started) / 1000 });
  }
}

if (writeTimings) {
  // Merged into the record, so each slice of a run can write its own files; files that are gone are dropped.
  const merged: Record<string, number> = { ...recorded };
  for (const { file, seconds } of outcomes) merged[file] = Math.round(seconds * 10) / 10;
  const kept = Object.entries(merged).filter(([file]) => existsSync(resolve(ROOT, file))).sort(([a], [b]) => a.localeCompare(b));
  writeFileSync(TIMINGS, `${JSON.stringify(Object.fromEntries(kept), null, 2)}\n`);
  console.log(`\nWrote the time of ${outcomes.length} test files into tests/timings.json.`);
}

console.log('\n=== Summary ===');
for (const { file, ok, seconds } of outcomes) console.log(`${ok ? 'pass' : 'FAIL'}  ${file}  (${seconds.toFixed(1)} s)`);
const failed = outcomes.filter(o => !o.ok).length + (stray.length && !requested.length ? 1 : 0);
console.log(failed === 0 ? `\n${outcomes.length} test files passed.` : `\n${failed} problem(s): ${outcomes.filter(o => !o.ok).length} failed of ${outcomes.length} test files${stray.length && !requested.length ? `, ${stray.length} outside a suite folder` : ''}.`);
process.exit(failed === 0 ? 0 : 1);
