/**
 * REND-04, D-37: the render pool (apps/cli/render/pool.ts). One module decides how many sheets render at once from the
 * machine, for whichever backend draws them: the cores set a ceiling, the memory (the container's limit or the machine's)
 * sets another, and the lanes drain one queue with a failing sheet never stopping the others. The last test runs the export
 * of a copy of the primitives fixture and reads the lane count and the pool start from --timings.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXPORTER_RESERVE_MB, LANE_MB, MAX_DEFAULT_JOBS, defaultJobs, jobsFor, memoryBudgetMb, poolClock, runLanes } from '../../apps/cli/render/pool.js';

console.log('🧪 Checking the render pool...\n');

const GIB = 1024 ** 3;
const chromiumLane = LANE_MB.chromium;

// Test 1: Chromium takes the performance cores less one, at most MAX_DEFAULT_JOBS, and what the memory holds.
assert.equal(jobsFor({ backend: 'chromium', cores: 8, perfCores: 8, memoryBudgetMb: 64000 }), MAX_DEFAULT_JOBS, 'a big machine stops at the default ceiling');
assert.equal(jobsFor({ backend: 'chromium', cores: 4, perfCores: 4, memoryBudgetMb: 64000 }), 3, 'the performance cores less one');
assert.equal(jobsFor({ backend: 'chromium', cores: 2, perfCores: 2, memoryBudgetMb: 64000 }), 1, 'two cores give one lane (the pinned 2 vCPU target)');
assert.ok(jobsFor({ backend: 'chromium', cores: 16, perfCores: 16, memoryBudgetMb: chromiumLane * 2 }) <= 2, 'the memory budget caps the lanes');
assert.equal(jobsFor({ backend: 'chromium', cores: 16, perfCores: 16, memoryBudgetMb: chromiumLane * 2 }), 2);
assert.equal(jobsFor({ backend: 'chromium', cores: 16, perfCores: 16, memoryBudgetMb: chromiumLane - 1 }), 1, 'a budget under one lane still gives one');
assert.equal(jobsFor({ backend: 'chromium', cores: 16, perfCores: 16, memoryBudgetMb: 0 }), 1, 'no budget still gives one');
assert.equal(jobsFor({ backend: 'chromium', cores: 1, perfCores: 1, memoryBudgetMb: 64000 }), 1, 'one core still gives one lane');

// Test 2: an in-process backend draws on a thread and uses every core; the memory caps it the same way.
assert.equal(jobsFor({ backend: 'napi', cores: 2, perfCores: 2, memoryBudgetMb: 64000 }), 2, 'an in-process backend uses every core');
assert.equal(jobsFor({ backend: 'napi', cores: 12, perfCores: 8, memoryBudgetMb: 64000 }), 12, 'and is not held to the Chromium ceiling');
assert.equal(jobsFor({ backend: 'napi', cores: 12, perfCores: 8, memoryBudgetMb: chromiumLane * 3 }), 3, 'a backend with no lane cost of its own costs as much as Chromium');
assert.equal(jobsFor({ backend: 'napi', cores: 12, perfCores: 8, memoryBudgetMb: 0 }), 1);

// Test 3: the memory budget is the container's limit, or the machine's memory, less what the exporter keeps.
assert.equal(memoryBudgetMb({ cgroupText: '2147483648\n', totalBytes: 8e9 }), 2048 - EXPORTER_RESERVE_MB, 'a 2 GiB container');
assert.equal(memoryBudgetMb({ cgroupText: '2147483648\n', totalBytes: 8e9 }), 1024);
assert.equal(memoryBudgetMb({ cgroupText: 'max\n', totalBytes: 12 * GIB }), 12 * 1024 - EXPORTER_RESERVE_MB, '"max" means no container limit: the machine\'s memory');
assert.equal(memoryBudgetMb({ cgroupText: '', totalBytes: 8 * GIB }), 8 * 1024 - EXPORTER_RESERVE_MB, 'no cgroup file');
assert.equal(memoryBudgetMb({ cgroupText: '16777216', totalBytes: 8e9 }), 0, 'a limit under the exporter\'s share leaves nothing, never a negative budget');
assert.equal(memoryBudgetMb({ cgroupText: String(64 * GIB), totalBytes: 8 * GIB }), 8 * 1024 - EXPORTER_RESERVE_MB, 'a limit above the machine\'s memory is the machine\'s');
// T-03-88: a damaged cgroup file never makes the budget NaN or the lanes zero.
for (const damaged of ['garbage', '-5', '0', '1e9', '12 34', '\u0000', 'NaN']) {
  const budget = memoryBudgetMb({ cgroupText: damaged, totalBytes: 8 * GIB });
  assert.equal(budget, 8 * 1024 - EXPORTER_RESERVE_MB, `"${damaged}" falls back to the machine's memory`);
}
assert.equal(memoryBudgetMb({ cgroupText: 'garbage', totalBytes: Number.NaN }), 0, 'nothing known: no budget, and jobsFor still gives one lane');
assert.equal(jobsFor({ backend: 'chromium', cores: 8, perfCores: 8, memoryBudgetMb: Number.NaN }), 1, 'a NaN budget gives one lane');
assert.ok(defaultJobs('chromium') >= 1 && defaultJobs('chromium') <= MAX_DEFAULT_JOBS, 'the default on this machine is a lane count in range');

// The pool clock: from the first open to the first session ready, 0 when nothing opened.
{
  let t = 0;
  const clock = poolClock(() => t);
  assert.equal(clock.ms(), 0, 'no session opened yet');
  const open = clock.wrap(async () => {
    t += 40;
    return 'session';
  });
  t = 100;
  await open();
  t = 500;
  await open();
  assert.equal(clock.ms(), 40, 'the first open to the first session ready, never the later ones');
}

// Test 4: lanes drain one queue, open at most `size` sessions, close every one, and a failing sheet does not stop the others.
{
  const opened: number[] = [];
  const closed: number[] = [];
  const running = { now: 0, peak: 0 };
  const settled: number[] = [];
  const tasks = Array.from({ length: 10 }, (_, i) => i);
  const outcomes = await runLanes(tasks, {
    size: 2,
    open: () => {
      const id = opened.length;
      opened.push(id);
      return { id, close: async () => void closed.push(id) };
    },
    run: async (session, task) => {
      running.peak = Math.max(running.peak, ++running.now);
      await new Promise((done) => setTimeout(done, 5));
      running.now--;
      if (task === 3) throw new Error('sheet 3 broke');
      return `${session.id}:${task}`;
    },
    onSettled: (_task, index) => void settled.push(index),
  });
  assert.equal(opened.length, 2, 'two lanes, two sessions');
  assert.deepEqual([...closed].sort(), [0, 1], 'both sessions are closed');
  assert.ok(running.peak <= 2, `no more than 2 sheets at once (${running.peak})`);
  assert.equal(outcomes.length, 10);
  assert.deepEqual(outcomes[3], { error: 'sheet 3 broke' }, 'the failing sheet is its own outcome');
  assert.equal(outcomes.filter((outcome) => 'result' in outcome).length, 9, 'the other nine finish');
  tasks.forEach((task, index) => {
    const outcome = outcomes[index];
    if (task !== 3) assert.ok('result' in outcome && outcome.result.endsWith(`:${task}`), `outcomes keep the order of the tasks (${index})`);
  });
  assert.deepEqual([...settled].sort((a, b) => a - b), tasks, 'every sheet is reported as it settles');
}
{
  // Fewer tasks than lanes open fewer sessions; no task opens none; a session that cannot close does not fail the run.
  let opens = 0;
  const open = () => (opens++, { close: async () => { throw new Error('already gone'); } });
  const some = await runLanes([1, 2], { size: 6, open, run: async (_s, task) => task * 2 });
  assert.equal(opens, 2, 'two tasks open two lanes');
  assert.deepEqual(some, [{ result: 2 }, { result: 4 }], 'a failing close is ignored');
  const none = await runLanes([], { size: 6, open, run: async () => 0 });
  assert.equal(opens, 2, 'no task opens no session');
  assert.deepEqual(none, []);
}

// Test 5: the export of the primitives fixture runs on the pool and says so in --timings.
const SOURCE = resolve('tests/fixtures/primitives');
for (const entry of readdirSync('examples')) if (entry.startsWith('zz-render-pool-')) rmSync(resolve('examples', entry), { recursive: true, force: true });
const name = `zz-render-pool-${process.pid}`;
const dir = resolve('examples', name);
try {
  cpSync(SOURCE, dir, { recursive: true, filter: (from) => !/[\\/](assets|review|\.diorama)([\\/]|$)/.test(from) });
  const sheets = (root: string): number => readdirSync(root, { withFileTypes: true }).reduce((n, entry) => n + (entry.isDirectory() ? sheets(resolve(root, entry.name)) : /\.(ts|js)$/.test(entry.name) ? 1 : 0), 0);
  const count = sheets(resolve(dir, 'sheets'));
  const run = (...args: string[]) => spawnSync(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), resolve('apps/cli/export.ts'), `examples/${name}`, '--timings', '--no-cache', ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined } });
  const poolLine = (stderr: string) => {
    const lines = stderr.split('\n').filter((line) => line.startsWith('{"pool"'));
    assert.equal(lines.length, 1, `one pool line on stderr: ${stderr}`);
    return JSON.parse(lines[0]) as { pool: string; jobs: number; poolStartMs: number };
  };

  const exported = run();
  assert.equal(exported.status, 0, `the export succeeds: ${exported.stdout} ${exported.stderr}`);
  assert.ok(existsSync(resolve(dir, 'assets')), 'sheets are written');
  const pool = poolLine(exported.stderr);
  assert.equal(pool.jobs, Math.min(defaultJobs('chromium'), count), 'the lanes are the default for the machine, at most one per sheet');
  assert.ok(Number.isFinite(pool.poolStartMs) && pool.poolStartMs > 0, `the pool took a measurable time to start (${pool.poolStartMs} ms)`);
  const phases = exported.stderr.split('\n').filter((line) => line.startsWith('{"timing"')).map((line) => JSON.parse(line).timing);
  assert.deepEqual(phases.sort(), ['browser', 'render', 'server', 'write'], 'the phase lines are as they were: the bench reads them');

  const one = run('--jobs', '1');
  assert.equal(one.status, 0, `${one.stdout} ${one.stderr}`);
  assert.equal(poolLine(one.stderr).jobs, 1, '--jobs still overrides the default');
  const many = run('--jobs', '99');
  assert.equal(many.status, 0, `${many.stdout} ${many.stderr}`);
  assert.equal(poolLine(many.stderr).jobs, count, '--jobs never opens more lanes than there are sheets');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('✨ The render pool tests passed.\n');
