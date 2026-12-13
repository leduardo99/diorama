#!/usr/bin/env node
/**
 * Diorama - asset exporter.
 *
 * Renders the sheets of a project (every `.ts` file under <project>/sheets/: `defineAsset`, and the
 * volume, rig, scenery, effect, item and HUD assets built on it) in headless Chromium through
 * apps/cli/runner.html, and writes each one into <project>/assets/ at the same path, as a PNG (or JPEG)
 * with its atlas JSON: frames across, directions down, pivot and `meta.data`. The project is found by
 * name in projects/, then examples/ (apps/cli/project.ts).
 *
 * Usage:
 *   npm run export -- <project> [subpath...] [options]
 *
 * Single sheet or folder (paths under sheets/):
 *   npm run export -- my-game props/crate
 *   npm run export -- my-game characters/goblin/
 *
 * Group sheet (apps/cli/sheet-runner.html):
 *   npm run export -- my-game icons/ --grid --gap=8
 *   npm run export -- my-game icons/ --compact --gap=12 --sheet-name=icons
 *
 * Review render (<project>/review/mockups/, never assets/; used by scenery-test):
 *   npm run export -- my-game props/crate --mockup
 *
 * Before rendering, the project's src/ and sheets/ are type checked (apps/cli/typecheck.ts, the check of
 * `npm run check`): with a type error nothing is exported, unless --force (for experiments).
 *   npm run export -- my-game props/crate --force
 *
 * Sheets render side by side (--jobs, default defaultJobs()), each lane in pages it keeps open (RunnerLane):
 * a sheet's module is imported into a page that already has the engine loaded, instead of a page per sheet.
 * Only what changed (missing, or older than the sheet or a local file it imports; apps/cli/freshness.ts):
 *   npm run export -- my-game --changed
 *
 * Machine-readable summary:
 *   npm run export -- my-game --json
 */

import { resolve, relative, dirname } from 'node:path';
import { stat, mkdir, readFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import pc from 'picocolors';
import {
  formatIssues, parseJson, projectConfigSchema, renderGroupRequestSchema, renderRequestSchema, validate,
  type ProjectConfig, type RenderGroupRequest, type RenderRequest,
} from '@diorama/schema';
import { IMAGE_EXTENSIONS, isOutOfDate } from './freshness.js';
import { LAYOUT, REVIEW, findProject, isSheetFile, missingProject, walkFiles } from './project.js';
import { createSourceReader } from './sources.js';
import { typeCheckProject } from './typecheck.js';
import { DEFAULT_MAX_PAGE } from './trim.js';
import { SheetError, type BackendSession } from './render/backend.js';
import { imageExtension } from './render/atlas.js';
import { backendFor, directionOf } from './directions.js';
import { formatFinding, judgeSheet, matchOverrides, readLockFile } from './checks.js';
import type { Finding } from '@diorama/core/checks';
import { createRenderCache } from './render/cache.js';
import { createKeyer } from './render/key.js';
import { createLockStamp, type LockSource } from './render/lock-hash.js';
import { nodeCacheStore, nodeSourceReader } from './render/node-store.js';
import { lazySession, renderGroup, renderSheet, type RenderCaching, type RenderedSheet } from './render/render-sheet.js';
import { groupTarget, writeRenderedSheet } from './render/write.js';

interface CliArgs {
  project?: string;
  subpath?: string;
  /** Every path filter given (`export -- <project> a/ b/c`); `subpath` is the first. */
  subpaths?: string[];
  scale?: number;
  format?: 'png' | 'jpeg';
  serverUrl?: string;
  help?: boolean;

  // Output directory mirroring (e.g. Godot project)
  outDir?: string;

  // Sheet / Group Export options:
  sheet?: 'grid' | 'compact';
  grid?: boolean;
  compact?: boolean;
  gap?: number;
  cols?: number;
  sheetName?: string;
  noJson?: boolean;
  both?: boolean;

  // Review render: context.preview = true, written into <project>/review/mockups/ (seam tests,
  // drafts). Never writes to assets/ and never mirrors to outDir.
  mockup?: boolean;

  // Machine-readable summary on stdout; human logs go to stderr.
  json?: boolean;

  // Export even when the project has type errors: skips the type check that runs first.
  force?: boolean;

  // Only the sheets whose image is missing or older than the sheet or a local file it imports (apps/cli/freshness.ts).
  changed?: boolean;

  // How many sheets render at once (pages kept open side by side); default: defaultJobs().
  jobs?: number;

  // One JSON line on stderr per finished sheet, for a program that shows the run's progress (the viewer's server).
  progress?: boolean;

  // One JSON line on stderr per phase of the run, for a benchmark (scripts/bench.ts).
  timings?: boolean;

  // Cut each frame to its drawn pixels and pack them in pages (apps/cli/trim.ts), no side larger than maxPage.
  trim?: boolean;
  maxPage?: number;

  // Render every sheet, neither reading nor writing the project's render cache (a benchmark measures drawing).
  noCache?: boolean;
}

const ALLOWED_FLAGS = [
  'grid', 'compact', 'gap', 'cols', 'sheet-name', 'out-dir', 'both', 'no-json',
  'scale', 'format', 'server', 'mockup', 'json', 'force', 'changed', 'jobs', 'progress', 'timings', 'trim', 'max-page', 'no-cache', 'help',
];
const VALUE_OPTIONS = ['gap', 'cols', 'sheet-name', 'out-dir', 'scale', 'format', 'server', 'jobs', 'max-page'];

/** The default --jobs never goes past this: each lane is a page, and a large sheet holds a few hundred MB while it renders. */
const MAX_DEFAULT_JOBS = 6;

/**
 * The cores that do the work: the performance cores on Apple silicon (the efficiency ones render a sheet several
 * times slower, and the last sheet to finish sets the time), the physical cores on other Macs, and the logical
 * processors elsewhere.
 */
function performanceCores(): number {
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

/** Sheets rendered at once by default: one per performance core, less one for the exporter, Vite and the browser. */
function defaultJobs(): number {
  return Math.max(1, Math.min(MAX_DEFAULT_JOBS, performanceCores() - 1));
}

interface AssetTask {
  /** The project's name (atlas `meta.project`). */
  project: string;
  /** The project folder from the repository root (`examples/soulkeeper`): where the runner imports the sheet from. */
  projectDir: string;
  sourceFullPath: string;
  sourceRelPath: string; // under sheets/, e.g. "icons/shield-badge.ts"
  outRelBase: string;    // e.g. "icons/shield-badge"
}

function parseArguments(): CliArgs {
  const rawArgs = process.argv.slice(2);
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === '--help' || arg === '-h') {
      return { help: true };
    }
    if (arg.startsWith('--')) {
      const [k, inline] = arg.slice(2).split(/=(.*)/s);
      if (!ALLOWED_FLAGS.includes(k)) {
        console.error(pc.red(`Error: unknown option "--${k}". Run with --help for the list.`));
        process.exit(1);
      }
      if (inline !== undefined) {
        flags[k] = inline;
      } else if (VALUE_OPTIONS.includes(k)) {
        // Accept "--gap 8" as well as "--gap=8".
        const next = rawArgs[i + 1];
        if (next === undefined || next.startsWith('--')) {
          console.error(pc.red(`Error: --${k} needs a value, for example --${k}=<value>.`));
          process.exit(1);
        }
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
    } else if (arg.startsWith('-')) {
      console.error(pc.red(`Error: unknown option "${arg}". Run with --help for the list.`));
      process.exit(1);
    } else {
      positionals.push(arg);
    }
  }

  const gridFlag = Boolean(flags['grid']);
  const compactFlag = Boolean(flags['compact']);
  if (gridFlag && compactFlag) {
    console.error(pc.red('Error: use either --grid or --compact, not both.'));
    process.exit(1);
  }
  const sheetValue = compactFlag ? 'compact' : gridFlag ? 'grid' : undefined;

  const jobsValue = flags['jobs'] !== undefined ? Number(flags['jobs']) : undefined;
  if (jobsValue !== undefined && (!Number.isInteger(jobsValue) || jobsValue < 1)) {
    console.error(pc.red(`Error: --jobs must be a whole number of 1 or more, got "${flags['jobs']}".`));
    process.exit(1);
  }

  if (flags['changed'] && (gridFlag || compactFlag)) {
    console.error(pc.red('Error: --changed picks single sheets to export; it does not combine with --grid or --compact.'));
    process.exit(1);
  }

  const maxPageValue = flags['max-page'] !== undefined ? Number(flags['max-page']) : undefined;
  if (maxPageValue !== undefined && (!Number.isInteger(maxPageValue) || maxPageValue < 64)) {
    console.error(pc.red(`Error: --max-page must be a whole number of px, 64 or more, got "${flags['max-page']}".`));
    process.exit(1);
  }
  if (flags['trim'] && (gridFlag || compactFlag)) {
    console.error(pc.red('Error: --trim cuts the frames of each sheet; --grid and --compact pack a folder of sheets into one. Use one or the other.'));
    process.exit(1);
  }
  const scaleValue = flags['scale'] ? Number(flags['scale']) : undefined;
  if (scaleValue !== undefined && !(scaleValue > 0)) {
    console.error(pc.red(`Error: --scale must be a number above 0, got "${flags['scale']}".`));
    process.exit(1);
  }
  const gapValue = flags['gap'] !== undefined ? Number(flags['gap']) : undefined;
  if (gapValue !== undefined && !(gapValue >= 0)) {
    console.error(pc.red(`Error: --gap must be a number of px, 0 or more, got "${flags['gap']}".`));
    process.exit(1);
  }
  const formatValue = flags['format'] !== undefined ? String(flags['format']) : undefined;
  if (formatValue !== undefined && formatValue !== 'png' && formatValue !== 'jpeg') {
    console.error(pc.red(`Error: --format must be "png" or "jpeg", got "${formatValue}".`));
    process.exit(1);
  }

  return {
    project: positionals[0],
    subpath: positionals[1],
    subpaths: positionals.slice(1),
    scale: scaleValue,
    format: formatValue as 'png' | 'jpeg' | undefined,
    serverUrl: flags['server'] ? String(flags['server']) : undefined,
    outDir: flags['out-dir'] ? String(flags['out-dir']) : undefined,
    sheet: sheetValue,
    grid: gridFlag,
    compact: compactFlag,
    gap: gapValue,
    cols: flags['cols'] !== undefined ? Number(flags['cols']) : undefined,
    sheetName: flags['sheet-name'] ? String(flags['sheet-name']) : undefined,
    noJson: Boolean(flags['no-json']),
    both: Boolean(flags['both']),
    mockup: Boolean(flags['mockup']),
    json: Boolean(flags['json']),
    force: Boolean(flags['force']),
    changed: Boolean(flags['changed']),
    jobs: jobsValue,
    progress: Boolean(flags['progress']),
    timings: Boolean(flags['timings']),
    noCache: Boolean(flags['no-cache']),
    trim: Boolean(flags['trim']),
    maxPage: maxPageValue,
  };
}

function printHelp() {
  console.log(`
${pc.bold(pc.cyan('Diorama - Asset Exporter'))}

${pc.bold('Usage:')}
  npm run export -- <project> [subpath...] [options]
  Values can be written as --gap 8 or --gap=8. Use "npm run --silent" with --json.

${pc.bold('Assets:')}
  The project is found by name in projects/, then examples/ (or name one: examples/soulkeeper).
  Every .ts file under <project>/sheets/ is a sheet; each is written to <project>/assets/ at the same path.
  npm run export -- my-game                          # Export every sheet of the project
  npm run export -- my-game props/crate              # Export one sheet (sheets/props/crate.ts)
  npm run export -- my-game characters/goblin/       # Export every sheet in a folder
  npm run export -- my-game scenery/ props/          # Several folders or sheets at once

${pc.bold('Group sheets:')}
  npm run export -- my-game icons/ --grid           # One uniform cell grid of the folder's assets
  npm run export -- my-game icons/ --compact        # Packed tightly without overlap
  npm run export -- my-game icons/ --grid --gap=16  # Gap in pixels between items
  npm run export -- my-game icons/ --compact --sheet-name=icons  # Custom sheet name

${pc.bold('Type check:')}
  The project's src/ and sheets/ are type checked first (as npm run check does, about 2 s for the sample):
  with a type error nothing is exported and the errors are printed. --force skips the check.

${pc.bold('Speed:')}
  Sheets render side by side in pages that stay open: ${defaultJobs()} at a time here (one per performance core, less one);
  --jobs <n> sets it, and the output is the same with any number. The sample's 45 sheets took about 12 s on one
  developer's 8-core laptop (measured there with npm run export:sample, whole process).
  npm run export -- my-game --changed               # Only the sheets never exported, or older than their code
  --changed exports a sheet whose image is missing or older than the sheet or a local file it imports, however
  deep (the sheets the viewer marks as stale). The engine (packages/core, draw, volume and rig) does not count: after changing it, export all.

${pc.bold('Frames and directions:')}
  \`frames\` (with \`fps\` and optional \`animations\`) lay out a strip across; \`directions\` add one row per
  facing (S first, then clockwise on screen). Sheets with more than one cell, or with \`data\`, get an
  atlas JSON next to the PNG: frames named <direction>_<n> (or frame_<n>), pivot, meta.data.
  Create one with: npm run new-asset -- <project> <subpath> --engine volume|rig (sheets/<subpath>.ts)

${pc.bold('Options:')}
  --grid               Export group into an emergent uniform grid (maxW x maxH cells, grows row first)
  --compact            Export group packed compactly without overlap (emergent rectangle bin packing)
  --gap=<px>           Minimum pixel spacing between assets (default: 0)
  --cols=<num>         Manual column count for grid (e.g. --cols=4 for 4-column walk animation strip)
  --sheet-name=<name>  Custom name for sheet file (default: <folder>-grid.png or <folder>-compact.png)
  --out-dir=<dir>      Mirror / copy exported files to external project directory (e.g. Godot res://assets)
  --both               Export both individual assets AND the combined sheet
  --no-json            Disable generating the companion atlas metadata JSON file
  --scale=<num>        Override device scale factor (e.g. 2 for 2x retina)
  --format=<png|jpeg>  Override target output format
  --server=<url>       Use this running dev server (default: this checkout's viewer on 5173 if it runs, else a server of its own)
  --mockup             Review render (context.preview = true) into <project>/review/mockups/ (never touches assets/ or outDir)
  --json               Print a JSON summary on stdout (human logs go to stderr)
  --force              Export even when the project has type errors (skips the type check that runs first; for experiments)
  --changed            Only the sheets never exported, or older than the sheet or a local file it imports
  --jobs=<n>           Sheets rendered at once (default: ${defaultJobs()} here, the performance cores less one; at most ${MAX_DEFAULT_JOBS} by default)
  --progress           Print one JSON line on stderr per finished sheet: {"diorama":"progress","done":3,"total":12,"sheet":"props/crate"}
  --timings            Print one JSON line on stderr per phase of the run: {"timing":"render","ms":1234}, for typecheck, server,
                       browser, render and write (render and write add up the sheets' times across lanes); for scripts/bench.ts
  --trim               Cut each frame of a sheet with frames or directions to its drawn pixels and pack them in pages: much
                       smaller files, the same picture (the atlas says where each frame sat in its cell; PNG only)
  --max-page=<px>      Largest side of a trimmed page (default: ${DEFAULT_MAX_PAGE}); a sheet that does not fit gets more pages
  --no-cache           Draw every sheet, without reading or writing <project>/.diorama/cache/ (a sheet whose code, engine, options and
                       backend are unchanged is otherwise served from it; npm run cache -- clear <project> empties it)
  --help, -h           Show this help message
`);
}

/**
 * Every sheet under `dir`: each `.ts` file is one (no naming convention; helper code lives in src/). Sorted by path,
 * so the summary lists them in one order however the parallel renders finish.
 */
function findSheetFiles(dir: string): string[] {
  return walkFiles(dir).filter(isSheetFile).map((rel) => resolve(dir, rel));
}

/**
 * The sheets `--changed` exports: those with no image at their path in `outputDir`, or with an image older than the
 * sheet or a local file it imports (the viewer's stale rule, apps/cli/freshness.ts, with its second of slack).
 */
async function changedSheets(tasks: AssetTask[], outputDir: string): Promise<{ missing: AssetTask[]; stale: AssetTask[] }> {
  const reach = createSourceReader();
  const missing: AssetTask[] = [];
  const stale: AssetTask[] = [];
  for (const task of tasks) {
    const images = IMAGE_EXTENSIONS.map((ext) => resolve(outputDir, `${task.outRelBase}.${ext}`)).filter((file) => existsSync(file));
    if (images.length === 0) {
      missing.push(task);
      continue;
    }
    const { newest } = await reach(task.sourceFullPath);
    const mtimes = await Promise.all(images.map(async (file) => (await stat(file)).mtimeMs));
    if (mtimes.some((mtime) => isOutOfDate(newest, mtime))) stale.push(task);
  }
  return { missing, stale };
}

async function formatFileSize(bytes: number): Promise<string> {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** A sheet's export, as the summary and the log print it. */
interface SingleResult {
  outRelPath: string;
  outputPath: string;
  resLabel: string;
  size: string;
  elapsed: number;
  jsonRelPath?: string;
  /** How many frames its atlas holds. */
  frames?: number;
  /** A trimmed sheet's bytes, untrimmed and trimmed (all its pages). */
  bytes?: { before: number; after: number };
  /** For --timings: the time to import and render the sheet in the page, and the time to write its outputs. */
  renderMs: number;
  writeMs: number;
  /** What the art direction's checks found in the sheet (open findings, then the deviations its lock accepts); never fails the export (D-22). */
  judged?: { open: Finding[]; deviations: Finding[] };
}

/** Judges a drawn sheet with the checks of its art direction; absent for a direction with none. */
type Judge = (sheet: string, rendered: RenderedSheet) => { open: Finding[]; deviations: Finding[] };

/** The options every sheet of this run renders with, as the render request carries them. */
function renderOptions(args: CliArgs) {
  return {
    ...(args.scale !== undefined ? { scale: args.scale } : {}),
    ...(args.format ? { format: args.format } : {}),
    mockup: Boolean(args.mockup),
    trim: Boolean(args.trim),
    ...(args.maxPage !== undefined ? { maxPage: args.maxPage } : {}),
    noJson: Boolean(args.noJson),
  };
}

/** The request for one sheet, checked against the schema: a value it refuses is reported before any browser starts. */
function sheetRequest(task: AssetTask, args: CliArgs): RenderRequest {
  const checked = validate({ project: task.project, sheet: task.sourceRelPath, options: renderOptions(args) }, renderRequestSchema);
  if (!checked.ok) throw new SheetError(`the export options do not fit the render request:\n${formatIssues('export', checked.issues).join('\n')}`);
  return checked.value;
}

/** The request for a group sheet (`--grid`, `--compact`) of these sheets, checked like a sheet's. */
function groupRequest(tasks: AssetTask[], args: CliArgs, layout: 'grid' | 'compact'): RenderGroupRequest {
  const checked = validate({
    project: tasks[0].project,
    sheets: tasks.map((t) => t.sourceRelPath),
    layout,
    ...(args.gap !== undefined ? { gap: args.gap } : {}),
    ...(args.cols ? { cols: args.cols } : {}),
    ...(args.scale !== undefined ? { scale: args.scale } : {}),
    ...(args.format ? { format: args.format } : {}),
    mockup: Boolean(args.mockup),
    noJson: Boolean(args.noJson),
    ...(args.sheetName ? { sheetName: args.sheetName } : {}),
    ...(args.subpath ? { folder: args.subpath } : {}),
    ...(args.outDir ? { outDir: args.outDir } : {}),
  }, renderGroupRequestSchema);
  if (!checked.ok) throw new Error(`the export options do not fit the render request:\n${formatIssues('export', checked.issues).join('\n')}`);
  return checked.value;
}

async function exportSingleAsset(
  session: BackendSession,
  task: AssetTask,
  assetsDir: string,
  args: CliArgs,
  caching?: RenderCaching,
  lock?: LockSource,
  judge?: Judge,
): Promise<SingleResult> {
  const taskStart = Date.now();

  // Draw, build the atlas and trim (apps/cli/render/render-sheet.ts), then write.
  const rendered = await renderSheet(session, sheetRequest(task, args), caching, lock);
  const written = await writeRenderedSheet(rendered, assetsDir, task.outRelBase, { noJson: args.noJson });
  // The checks of the art direction look at the sheet that was written: their findings are printed, and never stop the export (D-22).
  const judged = judge && !args.mockup ? judge(task.outRelBase, rendered) : undefined;

  const elapsed = Date.now() - taskStart;
  return {
    outRelPath: `${task.outRelBase}.${imageExtension(rendered.format)}`,
    outputPath: written.imagePath,
    resLabel: rendered.label,
    size: await formatFileSize(written.imageBytes),
    elapsed,
    jsonRelPath: written.atlasPath ? relative(assetsDir, written.atlasPath).replace(/\\/g, '/') : undefined,
    frames: rendered.frames,
    bytes: rendered.trim,
    renderMs: rendered.backendMs,
    writeMs: elapsed - rendered.backendMs,
    ...(judged ? { judged } : {}),
  };
}

async function exportGroupSheet(
  session: BackendSession,
  tasks: AssetTask[],
  assetsDir: string,
  args: CliArgs,
  sheetMode: 'grid' | 'compact',
  caching?: RenderCaching,
  lock?: LockSource,
): Promise<{
  outRelPath: string;
  outputPath: string;
  resLabel: string;
  size: string;
  elapsed: number;
  jsonRelPath?: string;
}> {
  const taskStart = Date.now();
  const request = groupRequest(tasks, args, sheetMode);

  const rendered = await renderGroup(session, request, caching, lock);
  const { outRelBase } = groupTarget(request, rendered.format);
  const written = await writeRenderedSheet(rendered, assetsDir, outRelBase, { noJson: args.noJson });

  return {
    outRelPath: relative(assetsDir, written.imagePath).replace(/\\/g, '/'),
    outputPath: written.imagePath,
    resLabel: rendered.label,
    size: await formatFileSize(written.imageBytes),
    elapsed: Date.now() - taskStart,
    jsonRelPath: written.atlasPath ? relative(assetsDir, written.atlasPath).replace(/\\/g, '/') : undefined,
  };
}

async function main() {
  const args = parseArguments();

  if (args.help || !args.project) {
    printHelp();
    if (!args.project && !args.help) {
      console.error(pc.red('Error: Project name is required. Example: npm run export -- my-project\n'));
      process.exit(1);
    }
    return;
  }

  if (args.json) {
    // Keep stdout clean for the JSON summary: human logs go to stderr.
    console.log = console.error;
  }

  const rootDir = resolve(process.cwd());
  const ref = findProject(args.project, rootDir);
  if (!ref) {
    // `projects/<name>` (what the viewer runs) is answered with projects/ alone: the viewer has no samples to offer.
    const { message, hint } = missingProject(args.project, rootDir);
    console.error(pc.red(`\nError: ${message[0].toUpperCase()}${message.slice(1)}`));
    console.error(pc.yellow(hint));
    process.exit(1);
  }
  const projectName = ref.name;
  const projectDir = ref.dir;
  const sourceDir = resolve(projectDir, LAYOUT.sheets);
  // Review renders never share a folder with official outputs.
  const assetsDir = args.mockup ? resolve(projectDir, LAYOUT.review, REVIEW.mockups) : resolve(projectDir, LAYOUT.assets);

  // Load optional diorama.config.json from projectDir: every key is checked (apps/cli stops on an unknown key or a wrong type).
  const configFile = resolve(projectDir, 'diorama.config.json');
  let projectConfig: ProjectConfig = {};
  if (existsSync(configFile)) {
    const parsed = parseJson(await readFile(configFile, 'utf-8'), projectConfigSchema, `${ref.rel}/diorama.config.json`);
    if (!parsed.ok) {
      for (const line of parsed.lines) console.error(pc.red(line));
      process.exit(1);
    }
    projectConfig = parsed.value;
  }

  // Review renders never mirror to an external folder: they are not game assets.
  const effectiveOutDir = args.mockup ? undefined : (args.outDir || projectConfig.outDir);
  if (!args.scale && projectConfig.scale) {
    args.scale = Number(projectConfig.scale);
  }
  if (!args.format && projectConfig.format) {
    args.format = projectConfig.format;
  }
  if (!args.cols && projectConfig.cols) {
    args.cols = Number(projectConfig.cols);
  }
  if (args.gap === undefined && projectConfig.gap !== undefined) {
    args.gap = Number(projectConfig.gap);
  }

  if (!existsSync(sourceDir)) {
    console.error(pc.red(`\nError: Project "${projectName}" (${ref.rel}) has no "sheets/" directory: every exported sheet is a file there (npm run new-asset -- ${projectName} <subpath>).`));
    process.exit(1);
  }

  const allSources = findSheetFiles(sourceDir);
  if (allSources.length === 0) {
    console.log(pc.yellow(`\nNo sheets found in ${ref.rel}/sheets/. Nothing to export.`));
    return;
  }

  let targetSources = allSources;
  if (args.subpath) {
    const filters = (args.subpaths?.length ? args.subpaths : [args.subpath]).map((raw) => {
      const rawFilter = raw
        .replace(/\\/g, '/')
        .replace(/^\//, '')
        .replace(/\/+$/, '')
        .replace(/\.(ts|js)$/, '');
      return rawFilter.startsWith('sheets/') ? rawFilter.slice('sheets/'.length) : rawFilter;
    });

    targetSources = allSources.filter((file) => {
      const rel = relative(sourceDir, file).replace(/\\/g, '/').replace(/\.(ts|js)$/, '');
      return filters.some((f) => rel === f || rel.startsWith(f + '/'));
    });

    const unmatched = filters.filter((f) => !allSources.some((file) => {
      const rel = relative(sourceDir, file).replace(/\\/g, '/').replace(/\.(ts|js)$/, '');
      return rel === f || rel.startsWith(f + '/');
    }));
    if (unmatched.length && targetSources.length) {
      console.warn(pc.yellow(`No assets match: ${unmatched.join(', ')}`));
    }

    if (targetSources.length === 0) {
      console.error(
        pc.red(`\nNo sheets matching filter "${filters.join('", "')}" in project "${projectName}" (${ref.rel}/sheets/).`)
      );
      console.log(pc.gray('Available sheets:'));
      for (const f of allSources) {
        console.log(`  - ${relative(sourceDir, f).replace(/\\/g, '/')}`);
      }
      process.exit(1);
    }
  }

  const selected: AssetTask[] = targetSources.map((file) => {
    const rel = relative(sourceDir, file).replace(/\\/g, '/');
    const relBase = rel.replace(/\.(ts|js)$/, '');
    return {
      project: projectName,
      projectDir: ref.rel,
      sourceFullPath: file,
      sourceRelPath: rel,
      outRelBase: relBase,
    };
  });

  // --changed keeps the sheets whose image is missing or out of date; the others are left as they are.
  const changed = args.changed ? await changedSheets(selected, assetsDir) : undefined;
  const pick = changed ? new Set([...changed.missing, ...changed.stale]) : undefined;
  const tasks = pick ? selected.filter((task) => pick.has(task)) : selected;

  const isSheetExport = Boolean(args.sheet);
  const sheetMode = args.sheet === 'compact' ? 'compact' : 'grid';
  const jobs = Math.max(1, Math.min(args.jobs ?? defaultJobs(), tasks.length));

  console.log(
    `\n${pc.bold(pc.cyan('Diorama Export'))} [project: ${pc.bold(projectName)} (${ref.rel})] (${tasks.length} asset${tasks.length === 1 ? '' : 's'})` +
    (isSheetExport ? pc.magenta(` [SHEET: ${sheetMode.toUpperCase()}${args.gap ? `, gap: ${args.gap}px` : ''}${args.cols ? `, cols: ${args.cols}` : ''}]`) : '') +
    (!isSheetExport && tasks.length > 1 ? pc.gray(` [${jobs} at a time]`) : '')
  );
  if (changed) {
    const upToDate = selected.length - tasks.length;
    console.log(pc.gray(`  --changed: ${changed.missing.length} never exported, ${changed.stale.length} older than their code, ${upToDate} up to date (of ${selected.length}).`));
  }

  const startTime = Date.now();
  const report: {
    project: string;
    mode: 'official' | 'mockup';
    outputDir: string;
    /** The type check that runs first: `clean`, `failed` (nothing exported) or `skipped` (--force, or --changed with nothing to export). */
    typeCheck: 'clean' | 'failed' | 'skipped';
    /** The project's type errors, in tsc's format (the check stops the export on them, unless --force). */
    typeErrors: string[];
    /** With --changed: the sheets left out because their image is newer than their code. */
    upToDate?: number;
    outputs: Array<{ asset: string; path: string; absolutePath: string; size: string; resolution: string; frames?: number; atlas?: string }>;
    errors: Array<{ asset: string; message: string }>;
    /** What the art direction's checks found in the sheets this run drew: open findings, and the deviations the style lock accepts. They never fail the export. */
    findings: Finding[];
    deviations: Finding[];
  } = {
    project: projectName,
    mode: args.mockup ? 'mockup' : 'official',
    outputDir: relative(rootDir, assetsDir).replace(/\\/g, '/'),
    typeCheck: 'skipped',
    typeErrors: [],
    ...(changed ? { upToDate: selected.length - tasks.length } : {}),
    outputs: [],
    errors: [],
    findings: [],
    deviations: [],
  };

  // Nothing to export: no type check, no browser.
  if (tasks.length === 0) {
    console.log(pc.green(`  Up to date: every sheet's image is newer than its code. Nothing exported.`));
    if (args.json) process.stdout.write(JSON.stringify({ ...report, successCount: 0, failCount: 0 }, null, 2) + '\n');
    return;
  }

  // --timings: the run's phases in ms. typecheck, server and browser are wall time; render and write add up the sheets' times across lanes.
  const timings = { typecheck: 0, server: 0, browser: 0, render: 0, write: 0 };

  // Broken code must not produce sheets: the project's type check (the one of `npm run check`) runs first.
  if (args.force) {
    console.log(pc.yellow('  Type check skipped (--force).'));
  } else {
    const types = typeCheckProject(ref, rootDir, { game: false });
    report.typeErrors = types.projectErrors;
    timings.typecheck = types.ms;
    report.typeCheck = types.projectErrors.length ? 'failed' : 'clean';
    if (types.projectErrors.length) {
      console.error(pc.red(`\nError: ${projectName} has ${types.projectErrors.length} type error(s), so nothing was exported:`));
      for (const line of types.projectErrors) console.error(`  ${line}`);
      console.error(pc.yellow(`Fix them (npm run check -- ${projectName} lists them with the layout rules), or pass --force to export anyway.`));
      if (args.json) process.stdout.write(JSON.stringify({ ...report, successCount: 0, failCount: 0 }, null, 2) + '\n');
      process.exit(1);
    }
    const others = types.otherErrors.length ? pc.yellow(`; ${types.otherErrors.length} outside the project, in the engine files it imports`) : '';
    console.log(pc.gray(`  Type check: clean (${(types.ms / 1000).toFixed(1)}s)`) + others);
  }

  // The render request is checked before any browser starts: a flag the schema refuses is one message, nothing half-exported.
  try {
    if (isSheetExport) groupRequest(tasks, args, sheetMode);
    if (!isSheetExport || args.both) sheetRequest(tasks[0], args);
  } catch (err) {
    console.error(pc.red(`\nError: ${(err as Error).message}`));
    process.exit(1);
  }

  // The project's art direction (its style lock's, apps/cli/directions.ts) picks the backend. Vite and Chromium start when the first
  // session opens, never before: a run with nothing to render does not pay for them, and a pixel project starts neither.
  const direction = directionOf(ref);
  if (args.trim && !direction.trim) console.log(pc.gray(`  --trim does not apply to a ${direction.id} project: its sheets keep their cells whole.`));
  const backend = backendFor(direction, { rootDir, serverUrl: args.serverUrl });
  const project = { dir: ref.rel, name: projectName };

  // The render cache (REND-02): a sheet whose code, engine, backend and options are unchanged is served from
  // <project>/.diorama/cache/ and nothing is drawn. Sessions open on their first miss, so a run of hits starts no browser.
  const sources = nodeSourceReader(rootDir);
  // What the style lock says now: the atlas of every sheet carries its hash (D-38), with the cache or without it (--no-cache), and a Chromium sheet is cached with it.
  const lock = createLockStamp(sources.read, sources.list, ref.rel);
  const caching: RenderCaching | undefined = args.noCache
    ? undefined
    : {
        cache: createRenderCache(nodeCacheStore(projectDir)),
        keyer: createKeyer({ read: sources.read, list: sources.list, projectDir: ref.rel, backend: { id: backend.id, version: await backend.version() } }),
      };

  // The checks of the art direction (apps/cli/checks.ts) judge each sheet right after it is drawn; a direction with none judges nothing.
  const styleLock = direction.checks.length ? readLockFile(projectDir) : null;
  const judge: Judge | undefined = direction.checks.length ? (sheet, rendered) => {
    const split = matchOverrides(judgeSheet(direction, sheet, rendered, styleLock), styleLock);
    return { open: split.open, deviations: split.deviations };
  } : undefined;

  let successCount = 0;
  let failCount = 0;

  // --trim: what the trimmed sheets weighed untrimmed and weigh now, for the summary.
  const trimTotals = { sheets: 0, before: 0, after: 0 };

  // --progress: the sheets finished (exported or failed) of those this run exports, as they finish.
  const progressTotal = (isSheetExport ? 1 : 0) + (!isSheetExport || args.both ? tasks.length : 0);
  let progressDone = 0;
  const progress = (sheet: string) => {
    if (args.progress) process.stderr.write(JSON.stringify({ diorama: 'progress', done: ++progressDone, total: progressTotal, sheet }) + '\n');
  };

  /** The sessions opened, closed when the run ends however it ends. */
  const sessions: BackendSession[] = [];
  try {
    // 1. Export group sheet if requested
    if (isSheetExport) {
      const groupSession = lazySession(() => backend.open(project));
      sessions.push(groupSession);
      try {
        const sheetResult = await exportGroupSheet(
          groupSession,
          tasks,
          assetsDir,
          args,
          sheetMode,
          caching,
          lock,
        );

        console.log(
          `  ${pc.green('✔')} ${pc.bold(sheetResult.outRelPath)} ` +
          pc.gray(`(${sheetResult.resLabel}, ${tasks.length} assets, ${sheetResult.size}) `) +
          pc.dim(`${sheetResult.elapsed}ms`)
        );
        if (sheetResult.jsonRelPath) {
          console.log(`     ${pc.dim('↳ Atlas map:')} ${pc.cyan(sheetResult.jsonRelPath)}`);
        }
        if (effectiveOutDir) {
          const mirrorImg = resolve(rootDir, effectiveOutDir, relative(assetsDir, sheetResult.outputPath));
          await mkdir(dirname(mirrorImg), { recursive: true });
          await copyFile(sheetResult.outputPath, mirrorImg);
          if (sheetResult.jsonRelPath) {
            const srcJson = resolve(assetsDir, sheetResult.jsonRelPath);
            const mirrorJson = resolve(rootDir, effectiveOutDir, sheetResult.jsonRelPath);
            await copyFile(srcJson, mirrorJson);
          }
          console.log(`     ${pc.magenta('↳ Mirror synced:')} ${relative(rootDir, mirrorImg).replace(/\\/g, '/')}`);
        }
        console.log(
          `     ${pc.cyan('↳ Open to review:')} "${sheetResult.outputPath.replace(/\\/g, '/')}"`
        );
        report.outputs.push({
          asset: `${sheetResult.outRelPath}`,
          path: relative(rootDir, sheetResult.outputPath).replace(/\\/g, '/'),
          absolutePath: sheetResult.outputPath.replace(/\\/g, '/'),
          size: sheetResult.size,
          resolution: sheetResult.resLabel,
          atlas: sheetResult.jsonRelPath,
        });
        timings.render += sheetResult.elapsed;
        successCount++;
      } catch (err: any) {
        failCount++;
        report.errors.push({ asset: 'sheet', message: String(err.message || err) });
        console.error(
          `  ${pc.red('✖')} Sheet Export Failed: ${err.message || err}`
        );
      }
      progress(args.sheetName ?? 'sheet');
    }

    // 2. Export individual assets (when not sheet export, or when --both flag is passed): `jobs` lanes take the next
    // sheet off one queue, each in pages it keeps open. Lines print as sheets finish; the summary keeps the sheets' order.
    if (!isSheetExport || args.both) {
      const lanes = Array.from({ length: jobs }, () => lazySession(() => backend.open(project)));
      sessions.push(...lanes);
      const outcomes: Array<{ result: SingleResult } | { error: string }> = new Array(tasks.length);
      let next = 0;

      const printResult = async (result: SingleResult) => {
        console.log(
          `  ${pc.green('✔')} ${pc.bold(result.outRelPath)} ` +
          pc.gray(`(${result.resLabel}, ${result.size}) `) +
          pc.dim(`${result.elapsed}ms`)
        );
        if (result.jsonRelPath) {
          console.log(`     ${pc.dim('↳ Atlas map:')} ${pc.cyan(result.jsonRelPath)}`);
        }
        if (effectiveOutDir) {
          const mirrorPath = resolve(rootDir, effectiveOutDir, relative(assetsDir, result.outputPath));
          await mkdir(dirname(mirrorPath), { recursive: true });
          await copyFile(result.outputPath, mirrorPath);
          if (result.jsonRelPath) {
            const srcJson = resolve(assetsDir, result.jsonRelPath);
            const mirrorJson = resolve(rootDir, effectiveOutDir, result.jsonRelPath);
            await copyFile(srcJson, mirrorJson);
          }
          console.log(`     ${pc.magenta('↳ Mirror synced:')} ${relative(rootDir, mirrorPath).replace(/\\/g, '/')}`);
        }
        console.log(
          `     ${pc.cyan('↳ Open to review:')} "${result.outputPath.replace(/\\/g, '/')}"`
        );
        for (const finding of result.judged?.open ?? []) console.log(`     ${pc.yellow('⚠')} ${formatFinding(finding)}`);
        for (const finding of result.judged?.deviations ?? []) console.log(`     ${pc.dim('↳ declared deviation:')} ${pc.dim(formatFinding(finding))}`);
      };

      await Promise.all(lanes.map(async (lane) => {
        try {
          for (let index = next++; index < tasks.length; index = next++) {
            const task = tasks[index];
            try {
              const result = await exportSingleAsset(lane, task, assetsDir, args, caching, lock, judge);
              await printResult(result);
              outcomes[index] = { result };
            } catch (err: any) {
              const message = String(err?.message || err);
              outcomes[index] = { error: message };
              console.error(
                `  ${pc.red('✖')} ${pc.bold(task.outRelBase)} ` +
                pc.red(`FAILED: ${message}`)
              );
            }
            progress(task.outRelBase);
          }
        } finally {
          await lane.close();
        }
      }));

      tasks.forEach((task, index) => {
        const outcome = outcomes[index];
        if ('error' in outcome) {
          failCount++;
          report.errors.push({ asset: task.outRelBase, message: outcome.error });
          return;
        }
        const { result } = outcome;
        timings.render += result.renderMs;
        timings.write += result.writeMs;
        if (result.bytes) {
          trimTotals.sheets++;
          trimTotals.before += result.bytes.before;
          trimTotals.after += result.bytes.after;
        }
        report.findings.push(...(result.judged?.open ?? []));
        report.deviations.push(...(result.judged?.deviations ?? []));
        report.outputs.push({
          asset: task.outRelBase,
          path: relative(rootDir, result.outputPath).replace(/\\/g, '/'),
          absolutePath: result.outputPath.replace(/\\/g, '/'),
          size: result.size,
          resolution: result.resLabel,
          frames: result.frames,
          atlas: result.jsonRelPath,
        });
        successCount++;
      });
    }
  } finally {
    await Promise.all(sessions.map((session) => session.close().catch(() => {})));
    timings.server = backend.timings.server;
    timings.browser = backend.timings.browser;
    await backend.close();
  }

  // The tip is for a person at a terminal: a program that reads the output through a pipe (the viewer, whose New dialog
  // has its own Output select) never shows it.
  if (tasks.length > 1 && !isSheetExport && process.stdout.isTTY) {
    console.log(
      pc.dim(`  Tip: Combine into an atlas/sheet using --grid or --compact (e.g. npm run export -- ${args.project}${args.subpath ? ` ${args.subpath}` : ''} --grid --gap=8)`)
    );
  }

  if (args.timings) {
    for (const [timing, ms] of Object.entries(timings)) process.stderr.write(JSON.stringify({ timing, ms: Math.round(ms) }) + '\n');
  }

  const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(
    `\n${pc.bold('Summary:')} ${pc.green(`${successCount} output${successCount > 1 ? 's' : ''}`)}, ` +
    (failCount > 0 ? pc.red(`${failCount} failed`) : pc.gray('0 failed')) +
    pc.dim(` in ${totalTime}s\n`)
  );

  if (report.findings.length || report.deviations.length) {
    const open = report.findings.length;
    console.log(pc.yellow(`  Checks: ${open} finding${open === 1 ? '' : 's'}${report.deviations.length ? `, ${report.deviations.length} declared deviation${report.deviations.length === 1 ? '' : 's'}` : ''}. The export wrote every sheet; npm run check -- ${projectName} fails on the open ones, and npm run rules -- show <id> says why each rule exists.\n`));
  }

  const served = caching?.cache.stats;
  if (served && served.hits > 0) {
    console.log(pc.dim(`  Cache: ${served.hits} of ${served.hits + served.misses} sheet${served.hits + served.misses === 1 ? '' : 's'} came from ${ref.rel}/.diorama/cache/, unchanged since the last export (--no-cache draws them all).\n`));
  }

  if (trimTotals.sheets > 0) {
    const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    console.log(pc.cyan(`Trimmed ${trimTotals.sheets} sheet${trimTotals.sheets === 1 ? '' : 's'}: ${mb(trimTotals.before)} untrimmed, ${mb(trimTotals.after)} trimmed (${Math.round((1 - trimTotals.after / trimTotals.before) * 100)}% smaller).\n`));
  }

  if (args.json) {
    process.stdout.write(JSON.stringify({ ...report, successCount, failCount, ...(trimTotals.sheets > 0 ? { trim: trimTotals } : {}), ...(served ? { cache: { hits: served.hits, misses: served.misses } } : {}) }, null, 2) + '\n');
  }

  if (failCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(pc.red(`Fatal export error: ${err.stack || err.message || err}`));
  process.exit(1);
});
