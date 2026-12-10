/**
 * How the spike measures a command: wall time, the peak resident memory of the whole process tree (the sampler of
 * scripts/bench.ts, so the spike and the baseline count memory the same way) and, when the machine has one, the
 * cgroup's `memory.peak`. Both backends are measured as a child process started the same way, so what the report
 * compares is one command against another, not one command against a harness that also decodes PNGs.
 */

import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, writeSync } from 'node:fs';
import { arch, availableParallelism, cpus, platform } from 'node:os';
import { resolve } from 'node:path';
import { sampleTreeRss } from '../bench.js';

export const ROOT = resolve(import.meta.dirname, '..', '..');

export const round = (value: number, digits = 1): number => {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
};

export interface MeasuredRun {
  code: number;
  wallMs: number;
  peakRssMb: number;
  /** The cgroup's peak in MB for this run, when the machine can reset it between runs; null otherwise. */
  cgroupPeakMb: number | null;
  stdout: string;
  stderr: string;
}

/** Runs `node ...args` from the repository root and measures it. Never rejects on a non-zero exit: the caller decides. */
export function runMeasured(args: string[], cgroup: CgroupPeak): Promise<MeasuredRun> {
  cgroup.reset();
  const started = process.hrtime.bigint();
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  const sampler = sampleTreeRss(child.pid!, 100);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  return new Promise((done, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      const wallMs = Number(process.hrtime.bigint() - started) / 1e6;
      const peakKb = sampler.stop();
      done({ code: code ?? 1, wallMs: Math.round(wallMs), peakRssMb: round(peakKb / 1024), cgroupPeakMb: cgroup.read(), stdout, stderr });
    });
  });
}

// --- the cgroup the process runs in (the same reading as scripts/bench.ts) ---------------------------------------------

const CGROUP_ROOT = '/sys/fs/cgroup';

export function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
}

export function ownCgroup(): string | null {
  if (platform() !== 'linux') return null;
  const line = (readText('/proc/self/cgroup') ?? '').split('\n').find((l) => l.startsWith('0::'));
  const path = line ? line.slice(3) : '/';
  const dir = `${CGROUP_ROOT}${path === '/' ? '' : path}`;
  return existsSync(dir) ? dir : existsSync(CGROUP_ROOT) ? CGROUP_ROOT : null;
}

export interface CgroupPeak {
  reset: () => boolean;
  read: () => number | null;
  close: () => void;
}

/** `memory.peak` of the cgroup; a write of "0" to the same open file asks the kernel to reset it when the mount allows. */
export function openCgroupPeak(): CgroupPeak {
  const cgroup = ownCgroup();
  const file = cgroup ? `${cgroup}/memory.peak` : null;
  let fd: number | null = null;
  let resettable = false;
  if (file && existsSync(file)) {
    try {
      fd = openSync(file, 'r+');
      resettable = true;
    } catch {
      fd = null;
    }
  }
  return {
    reset() {
      if (fd === null) return false;
      try {
        writeSync(fd, '0');
        return true;
      } catch {
        resettable = false;
        return false;
      }
    },
    read() {
      // Without a reset the value is cumulative since the cgroup started: it would mislead, so it is not reported.
      if (!file || !resettable) return null;
      const text = readText(file);
      return text !== null && /^\d+$/.test(text) ? round(Number(text) / 1024 / 1024) : null;
    },
    close() {
      if (fd !== null) closeSync(fd);
    },
  };
}

// --- the environment of a report (the fields scripts/bench.ts writes, plus what the spike adds) -----------------------

export function environmentOf(extra: { chromium: string | null; pinning: string; runner: string | null }): Record<string, unknown> {
  let gitSha: string | null = null;
  try {
    gitSha = execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    // Not a checkout the report can name.
  }
  const dir = ownCgroup();
  const versionOf = (file: string): string | null => {
    try {
      return (JSON.parse(readFileSync(resolve(ROOT, file), 'utf8')) as { version: string }).version;
    } catch {
      return null;
    }
  };
  return {
    platform: platform(),
    arch: arch(),
    cpuModel: cpus()[0]?.model ?? null,
    availableParallelism: availableParallelism(),
    node: process.version,
    chromium: extra.chromium,
    playwright: versionOf('node_modules/playwright-core/package.json'),
    napiCanvas: versionOf('scripts/spike-rasterizer/node_modules/@napi-rs/canvas/package.json'),
    piscina: versionOf('scripts/spike-rasterizer/node_modules/piscina/package.json'),
    gitSha,
    pinning: extra.pinning,
    runner: extra.runner,
    cpusetEffective: dir ? readText(`${dir}/cpuset.cpus.effective`) : null,
    memoryMax: dir ? readText(`${dir}/memory.max`) : null,
  };
}
