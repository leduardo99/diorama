/**
 * The napi backend as a command: renders sheets of a project with `@napi-rs/canvas` in a pool of piscina worker threads and
 * writes `<out>/<sheet>.png` (and `.json` when the sheet has an atlas). scripts/spike-rasterizer/backends.ts starts it as a
 * child process, so the memory of the whole tree is sampled like the exporter's. It prints one JSON line on stdout:
 * `{"spike":"napi","startupMs":..,"sheets":{"<sheet>":{"renderMs":..,"threadId":..}}}`.
 *
 *   node --import tsx scripts/spike-rasterizer/render-napi.ts --out <dir> --workers <n> [--rotate <k>] [--mode <plain|batched>] [--dir <project>] <sheet...>
 *
 * --rotate k starts the sheet list k places further along, so that from run to run a sheet meets another worker thread
 * (piscina hands each task to the first idle thread): determinism is then tested across threads, not just across runs.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Piscina from 'piscina';
import type { RenderOutput, RenderTask } from './worker.js';

const startupMs = Math.round(process.uptime() * 1000);

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
}

const argv = process.argv.slice(2);
const sheets: string[] = [];
let out = '';
let workers = 2;
let rotate = 0;
let dir = 'examples/soulkeeper';
let mode = 'plain';
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--out') out = argv[++i] ?? '';
  else if (arg === '--workers') workers = Number(argv[++i]);
  else if (arg === '--rotate') rotate = Number(argv[++i]);
  else if (arg === '--mode') mode = argv[++i] ?? mode;
  else if (arg === '--dir') dir = argv[++i] ?? dir;
  else if (arg.startsWith('--')) fail(`unknown option "${arg}".`);
  else sheets.push(arg);
}
if (!out) fail('--out is required.');
if (!sheets.length) fail('name at least one sheet.');
if (!Number.isInteger(workers) || workers < 1) fail('--workers must be a whole number of 1 or more.');

// The worker threads copy this process's environment when they start, so the flag reaches canvas-shim.ts in each.
if (!['plain', 'batched'].includes(mode)) fail('--mode is plain or batched.');
process.env.SPIKE_NAPI_MODE = mode;

const pool = new Piscina<RenderTask, RenderOutput>({
  filename: pathToFileURL(resolve(import.meta.dirname, 'worker.ts')).href,
  minThreads: workers,
  maxThreads: workers,
  // The sheets are TypeScript and import the workspace packages by name: the threads load tsx like this process does.
  execArgv: ['--import', 'tsx'],
});

const order = sheets.map((_, i) => sheets[(i + rotate) % sheets.length]);
const report: Record<string, { renderMs: number; threadId: number }> = {};
try {
  await Promise.all(
    order.map(async (sheet) => {
      const result = await pool.run({ dir, sheet });
      const png = resolve(out, `${sheet}.png`);
      mkdirSync(dirname(png), { recursive: true });
      writeFileSync(png, result.png);
      if (result.atlas) writeFileSync(resolve(out, `${sheet}.json`), JSON.stringify(result.atlas, null, 2), 'utf-8');
      report[sheet] = { renderMs: result.renderMs, threadId: result.threadId };
    }),
  );
} finally {
  await pool.destroy();
}
process.stdout.write(`${JSON.stringify({ spike: 'napi', mode, startupMs, sheets: report })}\n`);
