/**
 * The render pool (REND-04, D-37): the one place that decides how many sheets render at once, and the loop that drains
 * them. The export asks `defaultJobs(backend)` for the lane count and hands its sheet tasks to `runLanes`; a backend plugs
 * in by opening one session per lane, so Chromium pages and any in-process renderer are sized by the same rule.
 *
 * The size follows the machine twice. The cores set the ceiling (a lane is a page for Chromium, so the performance cores
 * less one; an in-process backend draws on a thread and uses every core). The memory sets the other: each lane holds a
 * browser page or a canvas, so a container with little memory never opens more lanes than it can hold (`LANE_MB`).
 *
 * Nothing here starts a browser or a thread: a lane is a lazy session the caller made, opened by its first render.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';

/** The default lane count of a Chromium backend never goes past this: each lane is a page, and a large sheet holds a few hundred MB while it renders. */
export const MAX_DEFAULT_JOBS = 6;

/**
 * What one more lane costs in peak resident memory, in MB, by backend id. Chromium: the Phase 1 jobs matrix on the sample
 * (docs/perf/BASELINE.md) measured 1839 MB with one lane and 2438 MB with two, so 599 MB, rounded up to 50 MB. The figure
 * sums the memory of every process, counting a shared page twice, so it reads high: a budget built on it errs towards
 * fewer lanes. A backend with no entry costs as much as Chromium.
 */
export const LANE_MB: Record<string, number> = { chromium: 600 };

/** Memory kept for the exporter itself (and the dev server) before any lane is counted, in MB. */
export const EXPORTER_RESERVE_MB = 1024;

/** The container's memory limit under cgroup v2: a number of bytes, or `max` when there is none. */
const CGROUP_MEMORY_MAX = '/sys/fs/cgroup/memory.max';

/**
 * The cores that do the work: the performance cores on Apple silicon (the efficiency ones render a sheet several
 * times slower, and the last sheet to finish sets the time), the physical cores on other Macs, and the logical
 * processors elsewhere.
 */
export function performanceCores(): number {
  if (process.platform === 'darwin') {
    for (const key of ['hw.perflevel0.physicalcpu', 'hw.physicalcpu']) {
      try {
        const count = Number(execFileSync('sysctl', ['-n', key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
        if (Number.isInteger(count) && count > 0) return count;
      } catch {
        // not this key on this Mac
      }
    }
  }
  return availableParallelism();
}

/**
 * The memory the lanes may use, in MB: the container's limit when the cgroup file holds a number, the machine's memory
 * otherwise (the smaller of the two when both are known), less what the exporter keeps for itself. Anything that is not
 * a positive whole number (`max`, an empty or damaged file) means no container limit; a budget is never negative.
 */
export function memoryBudgetMb({ cgroupText, totalBytes }: { cgroupText: string; totalBytes: number }): number {
  const text = cgroupText.trim();
  const limit = /^\d+$/.test(text) ? Number(text) : 0;
  const total = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0;
  const bytes = limit > 0 && total > 0 ? Math.min(limit, total) : limit > 0 ? limit : total;
  return Math.max(0, Math.floor(bytes / 1024 / 1024) - EXPORTER_RESERVE_MB);
}

/**
 * How many lanes a machine runs for a backend, never fewer than 1. Chromium takes the performance cores less one (the
 * exporter, Vite and the browser share the last), at most MAX_DEFAULT_JOBS; an in-process backend takes every core. Both
 * stop where the memory budget runs out at the backend's lane cost.
 */
export function jobsFor({ backend, cores, perfCores, memoryBudgetMb: budget }: { backend: string; cores: number; perfCores: number; memoryBudgetMb: number }): number {
  const cost = LANE_MB[backend] ?? LANE_MB.chromium;
  const byMemory = Math.floor(budget / cost);
  const byCores = backend === 'chromium' ? Math.min(MAX_DEFAULT_JOBS, perfCores - 1) : cores;
  const lanes = Math.min(byCores, byMemory);
  return Number.isFinite(lanes) ? Math.max(1, lanes) : 1;
}

/** Sheets rendered at once by default on this machine, for a backend. */
export function defaultJobs(backend: string): number {
  let cgroupText = '';
  try {
    cgroupText = readFileSync(CGROUP_MEMORY_MAX, 'utf8');
  } catch {
    // no cgroup v2 here (macOS, Windows, an older kernel): the machine's memory is the budget
  }
  return jobsFor({ backend, cores: availableParallelism(), perfCores: performanceCores(), memoryBudgetMb: memoryBudgetMb({ cgroupText, totalBytes: totalmem() }) });
}

/**
 * Times the pool's start: from the first `open` call to the first session ready. Wrap the real open (`wrap`), read `ms()` at the
 * end; 0 when no session was ever opened (every sheet came from the cache).
 */
export function poolClock(now: () => number = () => performance.now()): { wrap<T>(open: () => Promise<T>): () => Promise<T>; ms(): number } {
  let started: number | undefined;
  let ready: number | undefined;
  return {
    wrap: (open) => async () => {
      started ??= now();
      const session = await open();
      ready ??= now();
      return session;
    },
    ms: () => (started !== undefined && ready !== undefined ? ready - started : 0),
  };
}

/** What a sheet came to: its result, or the message it failed with. */
export type LaneOutcome<Result> = { result: Result } | { error: string };

export interface LaneOptions<Task, Session extends { close(): Promise<void> }, Result> {
  /** How many lanes at most; fewer open when there are fewer tasks. */
  size: number;
  /** Makes a lane's session. Called once per lane, before its first task; a lazy session starts nothing until it is used. */
  open: () => Session;
  /** Closes a lane's session when its lane is done. Default: `session.close()`. A close that fails is ignored. */
  close?: (session: Session) => Promise<void>;
  /** Renders one task on a lane. A throw is that sheet's failure and the others go on. */
  run: (session: Session, task: Task, index: number) => Promise<Result>;
  /** Called as each sheet finishes, in the order they finish, with how it came out. */
  onSettled?: (task: Task, index: number, outcome: LaneOutcome<Result>) => void | Promise<void>;
}

/**
 * Drains `tasks` through `size` lanes: one session per lane, the next task to the next free lane, a failed sheet reported
 * as its outcome while the others go on, every session closed when its lane is done. The outcomes come back in the order of
 * `tasks`.
 */
export async function runLanes<Task, Session extends { close(): Promise<void> }, Result>(
  tasks: readonly Task[],
  options: LaneOptions<Task, Session, Result>,
): Promise<Array<LaneOutcome<Result>>> {
  const outcomes: Array<LaneOutcome<Result>> = new Array(tasks.length);
  const lanes = tasks.length === 0 ? 0 : Math.max(1, Math.min(Math.floor(options.size) || 1, tasks.length));
  const close = options.close ?? ((session: Session) => session.close());
  let next = 0;
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      const session = options.open();
      try {
        for (let index = next++; index < tasks.length; index = next++) {
          let outcome: LaneOutcome<Result>;
          try {
            outcome = { result: await options.run(session, tasks[index], index) };
          } catch (err: any) {
            outcome = { error: String(err?.message || err) };
          }
          outcomes[index] = outcome;
          await options.onSettled?.(tasks[index], index, outcome);
        }
      } finally {
        await close(session).catch(() => {});
      }
    }),
  );
  return outcomes;
}
