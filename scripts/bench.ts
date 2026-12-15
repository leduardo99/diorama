/**
 * Measures what Diorama costs on the target machine (2 cores, 12 GB): the wall time and peak memory of an export, and the
 * memory of the viewer on a short and on a long list. The Phase 1 baseline in docs/perf/ comes from this script, run in
 * CI inside the pinned container (docs/perf/ci-environment.md); later phases measure against that file.
 *
 *   tsx scripts/bench.ts [--project <path>] [--runs <n>] [--drop <n>] [--jobs <n>] [--jobs-matrix] [--viewer]
 *                        [--baseline <file>] [--targets <file> --scenario <A|B>] [--out <file>] [--pinning <text>]
 *                        [--runner <text>] [--dry] [--help]
 *
 *   --project <path>   The project to export (default examples/soulkeeper, the trimmed sample).
 *   --runs <n>         Exports to run (default 6). The first --drop of them are warm-up and left out of every median.
 *   --drop <n>         Runs dropped from the start (default 1).
 *   --jobs <n>         Lanes of the exporter (default: the exporter's own, `npm run export -- --help` says how many).
 *   --jobs-matrix      Also measure `--jobs 2`, reported beside the default lanes (export.jobs2).
 *   --viewer           Also measure the viewer on two lists: the sample (`npm run example`) and 1000 generated assets
 *                      (scripts/synthetic-assets.ts). Needs projects/soulkeeper and projects/bench-1000 free or made by this script.
 *   --baseline <file>  Compare export.default.wallMs and export.default.peakRssMb with that report; more than 20% worse
 *                      prints a GitHub `::warning` annotation. It never fails the run (D-05). A baseline measured on another
 *                      platform, architecture or core count is not comparable: the comparison is skipped with a notice.
 *   --targets <file>   Print one line per metric of that file (docs/perf/targets.json, the approved REND-05 targets) with the measured
 *                      value, the target and `ok` or `over`; it never fails the run. Needs --scenario.
 *   --scenario <A|B>   The scenario of the targets file to judge against: A (volume stays on Chromium) or B (volume on napi).
 *   --out <file>       Write the report as JSON there.
 *   --pinning <text>   How the machine was pinned (written into the report's environment), e.g. "container node:26-bookworm@sha256:...".
 *   --runner <text>    The runner's name and image (written into the report's environment).
 *   --dry              One run of tests/fixtures/primitives with no memory cap needed: a check that the harness works, on any machine.
 *
 * The type check is a step of its own (REND-03), so every run measures it apart: it removes the stamp and the incremental state of the project and
 * runs `typecheck` cold, which is the `typecheck` phase of the report (the key the baseline has), then runs `typecheck` again to time the answer from
 * the stamp (`typecheckCachedMs`), then exports. `exportWithTypecheckMs` is the export's wall time plus the cold type check: what an export cost
 * when it type checked first, the figure the baseline's wall time is comparable with.
 *
 * Every run removes the project's assets/, runs `node --import tsx apps/cli/export.ts <project> --timings --no-cache` (it measures drawing, never the render cache), measures the wall
 * time and samples the resident memory (RSS) of the whole process tree every 100 ms, keeping the maximum. RSS counts a page
 * shared by two processes twice, so a Chromium tree reads high; the cgroup's `memory.peak`, when the machine has one, is the
 * number the kernel enforces and is reported beside it (cumulative since the cgroup started unless this process may reset it).
 * Medians are of the runs that were not dropped. Nothing but the sample, the fixtures and the generated project is measured:
 * the report holds no environment variable and nothing of a user's projects/.
 *
 * `sampleTreeRss(pid, everyMs)` is exported for the scripts that measure other commands the same way.
 */

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { arch, availableParallelism, cpus, platform } from 'node:os';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readRunToken } from '../apps/cli/api-token.js';
import { benchReportSchema, benchTimingSchema, packageEnginesSchema, parseJson, perfTargetsSchema, type PerfTargets } from '@diorama/schema';

const ROOT = resolve(import.meta.dirname, '..');
/** The phases the export times itself; the type check is not one of them, the bench measures it apart. */
const PHASES = ['server', 'browser', 'render', 'write'] as const;
type Phase = (typeof PHASES)[number];
/** The phases of a run as the report keeps them: the export's, and the type check the bench ran before it. */
type RunPhases = Record<Phase, number> & { typecheck: number };
const SAMPLE_PROJECT = 'examples/soulkeeper';
const FIXTURE_PROJECT = 'tests/fixtures/primitives';
const WARN_RATIO = 1.2;

// --- memory of a process tree ---------------------------------------------------------------------------------------

interface ProcessInfo {
  ppid: number;
  rssKb: number;
}

/** Every process on the machine with its parent and resident memory: /proc on Linux, `ps` on macOS. */
export function snapshotProcesses(): Map<number, ProcessInfo> {
  const all = new Map<number, ProcessInfo>();
  if (platform() === 'linux') {
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        // The command name sits in parentheses and may hold spaces: the fields that matter start after the last ")".
        const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
        const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
        const rss = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${entry}/status`, 'utf8'));
        all.set(Number(entry), { ppid, rssKb: rss ? Number(rss[1]) : 0 });
      } catch {
        // The process ended between the listing and the read.
      }
    }
  } else {
    const text = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    for (const line of text.split('\n')) {
      const [pid, ppid, rss] = line.trim().split(/\s+/).map(Number);
      if (Number.isInteger(pid) && Number.isInteger(ppid)) all.set(pid, { ppid, rssKb: rss || 0 });
    }
  }
  return all;
}

/** `root` and every process below it. */
export function treeOf(all: Map<number, ProcessInfo>, root: number): number[] {
  const children = new Map<number, number[]>();
  for (const [pid, info] of all) children.set(info.ppid, [...(children.get(info.ppid) ?? []), pid]);
  const tree: number[] = [];
  const queue = [root];
  while (queue.length) {
    const pid = queue.pop()!;
    if (!all.has(pid)) continue;
    tree.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return tree;
}

/** The resident memory in kB of `root` and everything it started. */
export function treeRssKb(all: Map<number, ProcessInfo>, root: number): number {
  return treeOf(all, root).reduce((sum, pid) => sum + (all.get(pid)?.rssKb ?? 0), 0);
}

/**
 * Samples the resident memory of `pid` and all its descendants every `everyMs` and keeps the highest total.
 * `stop()` takes a last sample and returns that peak in kB. Chromium is many processes, so the largest single
 * process (what `/usr/bin/time -v` reports) would miss most of it.
 */
export function sampleTreeRss(pid: number, everyMs = 100): { stop: () => number } {
  let peakKb = 0;
  const sample = () => {
    try {
      peakKb = Math.max(peakKb, treeRssKb(snapshotProcesses(), pid));
    } catch {
      // A sample that cannot be taken is skipped; the next one tries again.
    }
  };
  sample();
  const timer = setInterval(sample, everyMs);
  return {
    stop() {
      clearInterval(timer);
      sample();
      return peakKb;
    },
  };
}

// --- the cgroup the process runs in ---------------------------------------------------------------------------------

const CGROUP_ROOT = '/sys/fs/cgroup';

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
}

function ownCgroup(): string | null {
  if (platform() !== 'linux') return null;
  const line = (readText('/proc/self/cgroup') ?? '').split('\n').find((l) => l.startsWith('0::'));
  const path = line ? line.slice(3) : '/';
  const dir = `${CGROUP_ROOT}${path === '/' ? '' : path}`;
  return existsSync(dir) ? dir : existsSync(CGROUP_ROOT) ? CGROUP_ROOT : null;
}

/** Reads `memory.peak` of the cgroup; a write of "0" to the same open file asks the kernel to reset it when the mount allows. */
function openCgroupPeak(): { reset: () => boolean; read: () => number | null; close: () => void } {
  const cgroup = ownCgroup();
  const file = cgroup ? `${cgroup}/memory.peak` : null;
  let fd: number | null = null;
  if (file && existsSync(file)) {
    try {
      fd = openSync(file, 'r+');
    } catch {
      try {
        fd = openSync(file, 'r');
      } catch {
        fd = null;
      }
    }
  }
  const bytes = () => {
    const text = file ? readText(file) : null;
    return text !== null && /^\d+$/.test(text) ? Number(text) : null;
  };
  return {
    reset() {
      if (fd === null) return false;
      try {
        writeSync(fd, '0');
        return true;
      } catch {
        return false;
      }
    },
    read() {
      const value = bytes();
      return value === null ? null : round(value / 1024 / 1024);
    },
    close() {
      if (fd !== null) closeSync(fd);
    },
  };
}

// --- numbers ---------------------------------------------------------------------------------------------------------

function round(value: number, digits = 1): number {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const medianOrNull = (values: Array<number | null>): number | null => {
  const present = values.filter((v): v is number => v !== null);
  return present.length ? round(median(present)) : null;
};

// --- one export ------------------------------------------------------------------------------------------------------

interface RunResult {
  /** The export alone: the type check is not in it. */
  wallMs: number;
  phases: RunPhases;
  peakRssMb: number;
  cgroupPeakMb: number | null;
  lanes: number | null;
  /** The type check answered from its stamp. */
  typecheckCachedMs: number;
  /** The export plus the cold type check. */
  exportWithTypecheckMs: number;
}

interface Series {
  lanes: number | null;
  runs: number;
  dropped: number;
  /** Medians of the runs that were kept. */
  wallMs: number;
  phases: RunPhases;
  peakRssMb: number;
  cgroupPeakMb: number | null;
  typecheckCachedMs: number;
  exportWithTypecheckMs: number;
  /** Every run, the dropped ones first. */
  runValues: RunResult[];
}

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
}

/** One `typecheck <project> --json` as the npm script runs it; the report's own `ms` and whether it came from the stamp. */
function typecheckOnce(project: string): { ms: number; cached: boolean } {
  const out = execFileSync(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'typecheck', project, '--json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const report = JSON.parse(out) as { ms: number; cached: boolean; ok: boolean };
  if (!report.ok) throw new Error(`${project} has type errors: npm run typecheck -- ${project} lists them.`);
  return { ms: report.ms, cached: report.cached };
}

function exportOnce(project: string, jobs: number | undefined, cgroup: ReturnType<typeof openCgroupPeak>): Promise<RunResult> {
  rmSync(resolve(ROOT, project, 'assets'), { recursive: true, force: true });
  // The type check, cold (no stamp, no incremental state), then from its stamp: two runs of the step, neither in the export's wall time.
  rmSync(resolve(ROOT, project, '.diorama', 'typecheck.json'), { force: true });
  rmSync(resolve(ROOT, project, '.diorama', 'typecheck.tsbuildinfo'), { force: true });
  const cold = typecheckOnce(project);
  const stamped = typecheckOnce(project);
  if (cold.cached || !stamped.cached) throw new Error(`the type check of ${project} was not cold and then cached (cold cached: ${cold.cached}, second cached: ${stamped.cached}).`);
  cgroup.reset();
  const args = ['--import', 'tsx', 'apps/cli/export.ts', project, '--timings', '--no-cache', ...(jobs ? ['--jobs', String(jobs)] : [])];
  const started = process.hrtime.bigint();
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  const sampler = sampleTreeRss(child.pid!, 100);
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (err += chunk));
  return new Promise((done, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      const wallMs = Number(process.hrtime.bigint() - started) / 1e6;
      const peakKb = sampler.stop();
      if (code !== 0) return reject(new Error(`the export of ${project} exited with ${code}:\n${(err + out).split('\n').slice(-25).join('\n')}`));
      const phases = {} as Record<Phase, number>;
      for (const line of err.split('\n')) {
        if (!line.startsWith('{"timing"')) continue;
        const timing = parseJson(line, benchTimingSchema, 'a timing line of the export');
        if (!timing.ok) return reject(new Error(timing.lines.join('\n')));
        phases[timing.value.timing] = timing.value.ms;
      }
      const missing = PHASES.filter((phase) => phases[phase] === undefined);
      if (missing.length) return reject(new Error(`the export printed no timing for: ${missing.join(', ')}`));
      const lanes = /(\d+) at a time/.exec(out);
      done({
        wallMs: Math.round(wallMs),
        phases: { typecheck: Math.round(cold.ms), ...phases },
        peakRssMb: round(peakKb / 1024),
        cgroupPeakMb: cgroup.read(),
        lanes: lanes ? Number(lanes[1]) : 1,
        typecheckCachedMs: Math.round(stamped.ms),
        exportWithTypecheckMs: Math.round(wallMs + cold.ms),
      });
    });
  });
}

async function exportSeries(project: string, runs: number, drop: number, jobs: number | undefined, cgroup: ReturnType<typeof openCgroupPeak>, label: string): Promise<Series> {
  const runValues: RunResult[] = [];
  for (let i = 0; i < runs; i++) {
    const run = await exportOnce(project, jobs, cgroup);
    runValues.push(run);
    console.error(`  ${label} run ${i + 1}/${runs}${i < drop ? ' (dropped)' : ''}: ${(run.wallMs / 1000).toFixed(1)} s, peak ${run.peakRssMb} MB`);
  }
  const kept = runValues.slice(drop);
  const phases = {} as RunPhases;
  for (const phase of ['typecheck', ...PHASES] as const) phases[phase] = Math.round(median(kept.map((r) => r.phases[phase])));
  return {
    lanes: kept[0]?.lanes ?? null,
    runs,
    dropped: drop,
    wallMs: Math.round(median(kept.map((r) => r.wallMs))),
    phases,
    peakRssMb: round(median(kept.map((r) => r.peakRssMb))),
    cgroupPeakMb: medianOrNull(kept.map((r) => r.cgroupPeakMb)),
    typecheckCachedMs: Math.round(median(kept.map((r) => r.typecheckCachedMs))),
    exportWithTypecheckMs: Math.round(median(kept.map((r) => r.exportWithTypecheckMs))),
    runValues,
  };
}

// --- the viewer ------------------------------------------------------------------------------------------------------

interface ViewerEntry {
  project: string;
  assets: number;
  heapMb: number;
  rssMb: number;
}

async function freePort(): Promise<number> {
  return new Promise((done, reject) => {
    const server = createNetServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => done(port));
    });
  });
}

/** Starts this checkout's Vite on a port of its own (never 5173, which is the viewer a person may have open). */
async function startViewerServer(): Promise<{ origin: string; process: ChildProcess; stop: () => Promise<void> }> {
  const port = await freePort();
  const vite = resolve(ROOT, 'node_modules/vite/bin/vite.js');
  const child = spawn(process.execPath, [vite, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr!.on('data', (chunk) => (stderr += chunk));
  const origin = `http://127.0.0.1:${port}`;
  for (let tries = 0; tries < 120; tries++) {
    if (child.exitCode !== null) throw new Error(`Vite exited with ${child.exitCode}:\n${stderr}`);
    try {
      // The API answers 401 without the run's token (apps/server/src/guard.ts); the server writes it to a file for tools like this.
      const token = readRunToken(ROOT, port);
      const answer = await fetch(`${origin}/__api/server`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
      if (answer.ok) break;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 500));
    if (tries === 119) throw new Error('Vite did not start in 60 s');
  }
  return {
    origin,
    process: child,
    stop: () =>
      new Promise((done) => {
        if (child.exitCode !== null) return done();
        child.once('close', () => done());
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5000).unref();
      }),
  };
}

/** Opens a project's asset list in a fresh Chromium, lets it settle, and reads the JS heap after a forced GC and the browser's RSS. */
async function measureList(origin: string, viteRoot: number, project: string): Promise<{ heapMb: number; rssMb: number; assets: number }> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true, args: ['--enable-webgl'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // The first-run tour would cover the list; the answer is remembered in the browser's storage.
    await context.addInitScript(() => localStorage.setItem('diorama:tour', 'declined'));
    const page = await context.newPage();
    await page.goto(`${origin}/viewer/p/${project}`, { waitUntil: 'load' });
    await page.waitForSelector('[role=option]', { timeout: 120_000 });
    await page.waitForFunction(() => [...document.querySelectorAll('[role=option] img')].every((img) => (img as HTMLImageElement).complete), undefined, { timeout: 120_000 });
    await page.waitForTimeout(1500);
    const assets = await page.evaluate(async (name) => {
      const catalog = (await (await fetch('/__api/assets')).json()) as Array<{ project: string }>;
      return catalog.filter((asset) => asset.project === name).length;
    }, project);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const heap = metrics.find((metric) => metric.name === 'JSHeapUsedSize')?.value ?? 0;
    // The browser's processes are the children of this one, apart from Vite's.
    const all = snapshotProcesses();
    const roots = [...all].filter(([pid, info]) => info.ppid === process.pid && pid !== viteRoot).map(([pid]) => pid);
    const rssKb = roots.reduce((sum, pid) => sum + treeRssKb(all, pid), 0);
    return { heapMb: round(heap / 1024 / 1024), rssMb: round(rssKb / 1024), assets };
  } finally {
    await browser.close();
  }
}

const SAMPLE_COPY = resolve(ROOT, 'projects/soulkeeper');
const SYNTHETIC_COPY = resolve(ROOT, 'projects/bench-1000');

/** The viewer lists live in projects/: stop before touching a folder that is somebody's project. */
function checkViewerFolders(): void {
  if (existsSync(SAMPLE_COPY)) fail('projects/soulkeeper exists: the viewer bench would replace or measure your project. Move it away, then run again.');
  if (existsSync(SYNTHETIC_COPY) && !existsSync(resolve(SYNTHETIC_COPY, '.synthetic-assets'))) fail('projects/bench-1000 exists and was not made by scripts/synthetic-assets.ts. Move it away, then run again.');
}

async function measureViewer(reps: number): Promise<{ viewer: Record<string, ViewerEntry>; viewerLists: Record<string, unknown> }> {
  checkViewerFolders();
  const sampleDir = SAMPLE_COPY;
  const syntheticDir = SYNTHETIC_COPY;
  const syntheticCommand = 'npx tsx scripts/synthetic-assets.ts --count 1000 --out projects/bench-1000';

  let server: Awaited<ReturnType<typeof startViewerServer>> | undefined;
  try {
    console.error('  Building the viewer lists ...');
    execFileSync(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'example'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/synthetic-assets.ts', '--count', '1000', '--out', 'projects/bench-1000'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    server = await startViewerServer();
    // A first visit makes Vite transform the viewer's modules; it is not measured.
    await measureList(server.origin, server.process.pid!, 'soulkeeper');
    const viewer: Record<string, ViewerEntry> = {};
    for (const [list, project] of [['sample', 'soulkeeper'], ['synthetic-1000', 'bench-1000']] as const) {
      const results = [];
      for (let i = 0; i < reps; i++) {
        results.push(await measureList(server.origin, server.process.pid!, project));
        console.error(`  viewer ${list} ${i + 1}/${reps}: heap ${results[i].heapMb} MB, RSS ${results[i].rssMb} MB, ${results[i].assets} assets`);
      }
      viewer[list] = {
        project,
        assets: results[0].assets,
        heapMb: round(median(results.map((r) => r.heapMb))),
        rssMb: round(median(results.map((r) => r.rssMb))),
      };
    }
    return {
      viewer,
      viewerLists: {
        sample: { project: 'soulkeeper', command: 'npm run example', assets: viewer.sample.assets },
        'synthetic-1000': { project: 'bench-1000', command: syntheticCommand, assets: viewer['synthetic-1000'].assets },
        measured: `median of ${reps} fresh Chromium launches, JS heap after HeapProfiler.collectGarbage, RSS of the browser's process tree`,
      },
    };
  } finally {
    await server?.stop();
    rmSync(sampleDir, { recursive: true, force: true });
    rmSync(syntheticDir, { recursive: true, force: true });
  }
}

// --- the baseline ----------------------------------------------------------------------------------------------------

function pick(report: unknown, path: string): number | null {
  let at: unknown = report;
  for (const key of path.split('.')) {
    if (at === null || typeof at !== 'object') return null;
    at = (at as Record<string, unknown>)[key];
  }
  return typeof at === 'number' ? at : null;
}

/** The version of the Playwright the report was measured with (npm's package.json, read loosely). */
function playwrightVersion(): string {
  const file = 'node_modules/playwright-core/package.json';
  const read = parseJson(readFileSync(resolve(ROOT, file), 'utf8'), packageEnginesSchema, file);
  if (!read.ok) fail(read.lines.join('\n'));
  return read.value.version ?? 'unknown';
}

/** Prints a GitHub warning for each metric more than 20% above the baseline's. Returns how many it printed. */
export function compareWithBaseline(current: unknown, baseline: unknown): number {
  const here = (current as { environment?: Record<string, unknown> }).environment ?? {};
  const there = (baseline as { environment?: Record<string, unknown> }).environment;
  if (there && (there.platform !== here.platform || there.arch !== here.arch || there.availableParallelism !== here.availableParallelism)) {
    console.log(`Baseline skipped: it was measured on ${there.platform}/${there.arch} with ${there.availableParallelism} cores, this run on ${here.platform}/${here.arch} with ${here.availableParallelism}.`);
    return 0;
  }
  let warnings = 0;
  for (const metric of ['export.default.wallMs', 'export.default.peakRssMb']) {
    const now = pick(current, metric);
    const was = pick(baseline, metric);
    if (now === null || was === null || was <= 0) continue;
    const percent = Math.round((now / was - 1) * 100);
    if (now > was * WARN_RATIO) {
      warnings++;
      console.log(`::warning title=Performance::${metric} is ${percent}% above the Phase 1 baseline (${now} against ${was})`);
    } else {
      console.log(`${metric}: ${now} against a baseline of ${was} (${percent >= 0 ? '+' : ''}${percent}%), within 20%.`);
    }
  }
  return warnings;
}

// --- the approved targets ----------------------------------------------------------------------------------------------

/** One line per metric of a scenario: what the bench measured, the approved bound, and `ok` or `over`. Informative: it never fails the run. Returns the lines. */
export function judgeTargets(report: unknown, targets: PerfTargets, scenario: 'A' | 'B'): string[] {
  const lines: string[] = [];
  for (const [name, target] of Object.entries(targets.scenarios[scenario].metrics)) {
    const bound = target.max !== undefined ? `at most ${target.max} ${target.unit}` : target.minSpeedup !== undefined ? `at least ${target.minSpeedup}x` : 'no bound';
    const measured = target.measuredBy === null ? null : pick(report, target.measuredBy);
    if (measured === null) {
      lines.push(`${name}: not measured by the bench yet (target ${bound})`);
      continue;
    }
    const meets = target.max !== undefined ? measured <= target.max : target.minSpeedup !== undefined ? measured >= target.minSpeedup : true;
    const stretch = target.stretch !== undefined ? `, stretch ${target.stretch} ${target.unit}` : '';
    lines.push(`${name}: ${measured} ${target.unit} against ${bound}${stretch}: ${meets ? 'ok' : 'over'}`);
  }
  return lines;
}

// --- main ------------------------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const values = ['--project', '--runs', '--drop', '--jobs', '--baseline', '--targets', '--scenario', '--out', '--pinning', '--runner'];
  const switches = ['--jobs-matrix', '--viewer', '--dry', '--help'];
  const given = new Map<string, string>();
  const on = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (switches.includes(arg)) on.add(arg);
    else if (values.includes(arg)) {
      const value = args[++i];
      if (value === undefined || value.startsWith('--')) fail(`${arg} needs a value.`);
      given.set(arg, value);
    } else fail(`unknown option "${arg}". The usage is at the top of scripts/bench.ts.`);
  }
  if (on.has('--help')) {
    console.log(readFileSync(resolve(ROOT, 'scripts/bench.ts'), 'utf8').split('*/')[0].replace(/^\/\*\*\n/, '').replace(/^ \* ?/gm, ''));
    return;
  }
  const scenario = given.get('--scenario');
  if (scenario !== undefined && scenario !== 'A' && scenario !== 'B') fail('--scenario is A or B.');
  if (given.has('--targets') && scenario === undefined) fail('--targets needs --scenario <A|B>: the targets differ with where the volume renders.');
  if (scenario !== undefined && !given.has('--targets')) fail('--scenario goes with --targets <file>.');
  const whole = (flag: string, fallback: number, min: number) => {
    const value = given.has(flag) ? Number(given.get(flag)) : fallback;
    if (!Number.isInteger(value) || value < min) fail(`${flag} must be a whole number of ${min} or more.`);
    return value;
  };
  const dry = on.has('--dry');
  const project = given.get('--project') ?? (dry ? FIXTURE_PROJECT : SAMPLE_PROJECT);
  const runs = whole('--runs', dry ? 1 : 6, 1);
  const drop = whole('--drop', dry ? 0 : 1, 0);
  if (drop >= runs) fail('--drop must leave at least one run.');
  const jobs = given.has('--jobs') ? whole('--jobs', 1, 1) : undefined;
  if (!existsSync(resolve(ROOT, project, 'sheets'))) fail(`${project} has no sheets/: name a project folder, e.g. ${SAMPLE_PROJECT}.`);

  if (on.has('--viewer')) checkViewerFolders();

  const { chromium } = await import('playwright');
  const probe = await chromium.launch({ headless: true });
  const chromiumVersion = probe.version();
  await probe.close();
  const cgroup = openCgroupPeak();
  const cgroupDir = ownCgroup();
  let gitSha: string | null = null;
  try {
    gitSha = execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    // Not a checkout the report can name.
  }
  const environment = {
    platform: platform(),
    arch: arch(),
    cpuModel: cpus()[0]?.model ?? null,
    availableParallelism: availableParallelism(),
    node: process.version,
    chromium: chromiumVersion,
    playwright: playwrightVersion(),
    gitSha,
    pinning: given.get('--pinning') ?? (dry ? 'none (dry run)' : 'none'),
    runner: given.get('--runner') ?? null,
    cpusetEffective: cgroupDir ? readText(`${cgroupDir}/cpuset.cpus.effective`) : null,
    memoryMax: cgroupDir ? readText(`${cgroupDir}/memory.max`) : null,
    cgroupPeakReset: cgroup.reset(),
  };

  console.error(`Bench: ${project}, ${runs} run${runs === 1 ? '' : 's'} (first ${drop} dropped), ${environment.availableParallelism} cores`);
  const report: Record<string, unknown> = {
    schema: 1,
    createdAt: new Date().toISOString(),
    project,
    runs,
    dropped: drop,
    medianOf: runs - drop,
    environment,
  };
  const exportSeriesResult: Record<string, Series> = {};
  exportSeriesResult.default = await exportSeries(project, runs, drop, jobs, cgroup, jobs ? `--jobs ${jobs}` : 'default lanes');
  if (on.has('--jobs-matrix')) exportSeriesResult.jobs2 = await exportSeries(project, runs, drop, 2, cgroup, '--jobs 2');
  report.export = exportSeriesResult;
  cgroup.close();

  if (on.has('--viewer')) {
    const measured = await measureViewer(3);
    report.viewer = measured.viewer;
    report.viewerLists = measured.viewerLists;
  }

  const text = JSON.stringify(report, null, 2);
  if (given.has('--out')) {
    const file = resolve(ROOT, given.get('--out')!);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text + '\n');
  }
  console.log(text);

  const targetsFile = given.get('--targets');
  if (targetsFile && scenario) {
    const file = resolve(ROOT, targetsFile);
    if (!existsSync(file)) fail(`no targets file at ${targetsFile}.`);
    const targets = parseJson(readFileSync(file, 'utf8'), perfTargetsSchema, targetsFile);
    if (!targets.ok) fail(targets.lines.join('\n'));
    console.log(`Targets of ${targetsFile}, scenario ${scenario} (${targets.value.condition}):`);
    for (const line of judgeTargets(report, targets.value, scenario)) console.log(`  ${line}`);
  }

  const baselineFile = given.get('--baseline');
  if (baselineFile) {
    if (existsSync(resolve(ROOT, baselineFile))) {
      const baseline = parseJson(readFileSync(resolve(ROOT, baselineFile), 'utf8'), benchReportSchema, baselineFile);
      if (baseline.ok) compareWithBaseline(report, baseline.value);
      else console.log(`The baseline at ${baselineFile} does not fit the report schema, so nothing is compared with it:\n${baseline.lines.join('\n')}`);
    } else console.log(`No baseline at ${baselineFile}: nothing to compare with.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(`Error: ${(error as Error).message}`);
      process.exit(1);
    },
  );
}
