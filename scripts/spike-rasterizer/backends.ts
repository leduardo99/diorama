/**
 * The render backends the spike compares, behind one interface. A backend renders a list of sheets of the trimmed sample
 * into a folder (`<sheet>.png`, and `<sheet>.json` when the sheet has an atlas) and says what it cost.
 *
 *   chromium  the exporter as it is: `apps/cli/export.ts` on the sample, warm headless Chromium (one page per lane).
 *   napi      `@napi-rs/canvas` (Skia in a native module) in piscina worker threads (scripts/spike-rasterizer/render-napi.ts).
 *   napi-batched  the same, with the path segments of every 2D context recorded in JS and flushed as one Path2D (batch-context.ts).
 *
 * Both run as a child process started from the repository root, and `measure.ts` samples the process tree of each, so the
 * numbers are one command against another. This interface lives in the spike only: Phase 1 switches no backend.
 */

import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { type CgroupPeak, ROOT, runMeasured } from './measure.js';

export const SAMPLE = 'examples/soulkeeper';

export interface RenderOptions {
  /** Worker threads of the napi backend. */
  workers: number;
  /** 0 for the warm-up, then 1, 2, ...: the napi backend rotates its sheet list by it, so a sheet meets another thread. */
  run: number;
  /** Lanes (`--jobs`) of the exporter; undefined is its own default. */
  jobs?: number;
  cgroup: CgroupPeak;
}

export interface RenderResult {
  wallMs: number;
  peakRssMb: number;
  cgroupPeakMb: number | null;
  /** chromium: the exporter's own phases (`--timings`), in ms; render and write add up the sheets' times across lanes. */
  phases?: Record<string, number>;
  /** chromium: how many sheets the exporter rendered at once. */
  lanes?: number;
  /** napi: the time spent importing the sheet and drawing it in the worker, per sheet. */
  renderMs?: Record<string, number>;
  /** napi: which worker thread rendered each sheet (the report says whether the pixels held across threads). */
  threads?: Record<string, number>;
  /** napi: the time from the start of the process to the first sheet being handed to a worker. */
  startupMs?: number;
}

export interface SpikeBackend {
  name: 'chromium' | 'napi' | 'napi-batched';
  render(sheets: string[], outDir: string, options: RenderOptions): Promise<RenderResult>;
}

/** The sample's folder for a sheet's outputs: `<project>/assets/<sheet>.png`. */
const assetsOf = (sheet: string, ext: 'png' | 'json') => resolve(ROOT, SAMPLE, 'assets', `${sheet}.${ext}`);

function fail(message: string): never {
  throw new Error(message);
}

export const chromiumBackend: SpikeBackend = {
  name: 'chromium',
  async render(sheets, outDir, { jobs, cgroup }) {
    // Each run starts from no output of these sheets, so a file left by an earlier run cannot pass for this run's.
    for (const sheet of sheets) for (const ext of ['png', 'json'] as const) rmSync(assetsOf(sheet, ext), { force: true });
    const args = ['--import', 'tsx', 'apps/cli/export.ts', SAMPLE, ...sheets, '--timings', '--no-cache', ...(jobs ? ['--jobs', String(jobs)] : [])];
    const run = await runMeasured(args, cgroup);
    if (run.code !== 0) fail(`the export of ${sheets.join(', ')} exited with ${run.code}:\n${(run.stderr + run.stdout).split('\n').slice(-25).join('\n')}`);
    const phases: Record<string, number> = {};
    for (const line of run.stderr.split('\n')) {
      if (!line.startsWith('{"timing"')) continue;
      const timing = JSON.parse(line) as { timing: string; ms: number };
      phases[timing.timing] = timing.ms;
    }
    const lanes = /(\d+) at a time/.exec(run.stdout);
    for (const sheet of sheets) {
      if (!existsSync(assetsOf(sheet, 'png'))) fail(`the export wrote no ${sheet}.png`);
      mkdirSync(dirname(resolve(outDir, `${sheet}.png`)), { recursive: true });
      cpSync(assetsOf(sheet, 'png'), resolve(outDir, `${sheet}.png`));
      if (existsSync(assetsOf(sheet, 'json'))) cpSync(assetsOf(sheet, 'json'), resolve(outDir, `${sheet}.json`));
    }
    return { wallMs: run.wallMs, peakRssMb: run.peakRssMb, cgroupPeakMb: run.cgroupPeakMb, phases, lanes: lanes ? Number(lanes[1]) : 1 };
  },
};

const napiBackendOf = (name: 'napi' | 'napi-batched'): SpikeBackend => ({
  name,
  async render(sheets, outDir, { workers, run, cgroup }) {
    const args = ['--import', 'tsx', 'scripts/spike-rasterizer/render-napi.ts', '--out', outDir, '--workers', String(workers), '--rotate', String(run), ...(name === 'napi' ? [] : ['--mode', 'batched']), ...sheets];
    const measured = await runMeasured(args, cgroup);
    if (measured.code !== 0) fail(`the napi render of ${sheets.join(', ')} exited with ${measured.code}:\n${(measured.stderr + measured.stdout).split('\n').slice(-25).join('\n')}`);
    const line = measured.stdout.split('\n').find((l) => l.startsWith('{"spike":"napi"'));
    if (!line) fail(`the napi render printed no report:\n${measured.stdout.slice(-500)}`);
    const printed = JSON.parse(line) as { startupMs: number; sheets: Record<string, { renderMs: number; threadId: number }> };
    const renderMs: Record<string, number> = {};
    const threads: Record<string, number> = {};
    for (const [sheet, value] of Object.entries(printed.sheets)) {
      renderMs[sheet] = value.renderMs;
      threads[sheet] = value.threadId;
    }
    return { wallMs: measured.wallMs, peakRssMb: measured.peakRssMb, cgroupPeakMb: measured.cgroupPeakMb, renderMs, threads, startupMs: printed.startupMs };
  },
});

export const napiBackend = napiBackendOf('napi');
export const napiBatchedBackend = napiBackendOf('napi-batched');

/** The backend of a name. The napi backend is loaded only when asked for: its packages live in scripts/spike-rasterizer/node_modules. */
export async function backendNamed(name: string): Promise<SpikeBackend> {
  if (name === 'chromium') return chromiumBackend;
  if (name === 'napi') return napiBackend;
  if (name === 'napi-batched') return napiBatchedBackend;
  fail(`unknown backend "${name}": use chromium, napi or napi-batched.`);
}
