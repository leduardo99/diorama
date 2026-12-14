/**
 * The rasterizer spike (FND-08, D-22..D-25): the same real sheets of the trimmed sample rendered by warm headless Chromium
 * (the exporter) and by `@napi-rs/canvas`, with wall time, peak memory, determinism, per-sheet pixel differences and a
 * side-by-side image. It measures and recommends; no backend switches (D-25), and nothing here is imported by the engine.
 *
 *   tsx scripts/spike-rasterizer/run.ts --backend <chromium|napi> [--compare <chromium|napi>] [--sheets <a,b,...>]
 *                                      [--runs <n>] [--workers <n>] [--jobs-matrix] [--pinning <text>] [--runner <text>] --out <dir>
 *
 *   --backend <name>   The backend measured (the subject).
 *   --compare <name>   A second backend whose renders the subject's are compared with (the reference). The same name twice
 *                      measures the harness against itself: two separate Chromium renders must differ in 0 pixels.
 *   --also <names>     Comma-separated further backends measured on the same sets (and in `--groups`), and compared pixel for pixel
 *                      with the subject and with the reference: `comparisonAlso` in the report.
 *   --sheets <list>    Comma-separated sheets of the sample, as paths under sheets/ without the extension, or `all` for every
 *                      sheet of the sample (the whole-project set of D-37: a volume project renders all of its sheets on the
 *                      volume backend). Default: the six spike sheets (ui/dialog-panel, vfx/soul-burst, props/tombstone,
 *                      scenery/crypt-wall, characters/guard/walk, characters/spider/walk).
 *   --runs <n>         Measured runs per backend (default 3), after one unmeasured warm-up run that is also checked for
 *                      determinism. Wall time and memory are medians of the measured runs.
 *   --workers <n>      Worker threads of the napi backend (default 2). Determinism is checked across all of them.
 *   --jobs-matrix      Also run the exporter with `--jobs 2`, the lanes of the pinned machine, as `chromium-jobs2`.
 *   --groups           Also measure `volume-rig` (every sheet but the ones of ui/ and vfx/, printed for information) and each sheet on
 *                      its own, for every backend: `measurements` in the report, beside `all`, the whole list. Each set gets its
 *                      own warm-up and runs.
 *   --legacy-directions  With --groups, measure Phase 1's two directions as well (`painted` is the sheets of ui/ and vfx/,
 *                      `2.5d` is the rest), so `decide.ts --rule d22` can still print that record. Not used for the D-37 verdict.
 *
 * Chromium's wall is the export alone: the exporter runs no type check since 03-02. The type check is its own step, so after the
 * Chromium series the harness times `typecheck <project>` once per measured run, cold (the stamp and the build info removed),
 * and every Chromium set carries `typecheckMs` and `wallMsWithTypecheck` (the export plus that step), the figure that keeps the
 * Phase 1 meaning of "with the type check".
 *   --pinning, --runner  How the machine was pinned and the runner's name, written into the report's environment.
 *   --out <dir>        Where the report and the renders go: <dir>/report.json, <dir>/<series>/run-<n>/, <dir>/side-by-side/.
 *
 * Numbers from a laptop only prove the harness works (D-03): the official ones come from CI, in the pinned container
 * (docs/perf/ci-environment.md). The report holds renders and numbers of the trimmed sample and nothing of a user's projects/.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';
import { listSheets } from '../../apps/cli/project.js';
import { canonicalJson, hashPixels } from '../../apps/cli/sheet-hash.js';
import { median } from '../bench.js';
import { type SpikeBackend, type RenderResult, SAMPLE, backendNamed } from './backends.js';
import { compareAtlas, comparePng, sideBySide } from './compare.js';
import { ROOT, environmentOf, openCgroupPeak, round } from './measure.js';

const DEFAULT_SHEETS = ['ui/dialog-panel', 'vfx/soul-burst', 'props/tombstone', 'scenery/crypt-wall', 'characters/guard/walk', 'characters/spider/walk'];

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
}

function parse(argv: string[]): Map<string, string> {
  const values = ['--backend', '--compare', '--also', '--sheets', '--runs', '--workers', '--pinning', '--runner', '--out'];
  const switches = ['--jobs-matrix', '--groups', '--legacy-directions'];
  const given = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (switches.includes(arg)) given.set(arg, 'true');
    else if (values.includes(arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) fail(`${arg} needs a value.`);
      given.set(arg, value);
    } else fail(`unknown option "${arg}". The usage is at the top of scripts/spike-rasterizer/run.ts.`);
  }
  return given;
}

interface RunRecord {
  wallMs: number;
  peakRssMb: number;
  cgroupPeakMb: number | null;
  /** Per sheet: the decoded-RGBA hash and the canonical-atlas hash of this run's output. */
  hashes: Record<string, { pixels: string; atlas: string | null }>;
  result: RenderResult;
  dir: string;
  warmup: boolean;
}

interface Series {
  id: string;
  backend: SpikeBackend['name'];
  options: { workers?: number; jobs?: number | null };
  records: RunRecord[];
}

const sheetFile = (dir: string, sheet: string, ext: 'png' | 'json') => resolve(dir, `${sheet}.${ext}`);

function hashesOf(dir: string, sheets: string[]): RunRecord['hashes'] {
  const out: RunRecord['hashes'] = {};
  for (const sheet of sheets) {
    let atlas: string | null = null;
    try {
      atlas = canonicalJson(JSON.parse(readFileSync(sheetFile(dir, sheet, 'json'), 'utf8')));
    } catch {
      // A sheet of one cell and no data has no atlas.
    }
    out[sheet] = { pixels: hashPixels(readFileSync(sheetFile(dir, sheet, 'png'))).pixels, atlas };
  }
  return out;
}

async function runSeries(id: string, backend: SpikeBackend, sheets: string[], runs: number, workers: number, jobs: number | undefined, outDir: string, cgroup: ReturnType<typeof openCgroupPeak>, keep = true): Promise<Series> {
  const records: RunRecord[] = [];
  // Run 0 is the warm-up: unmeasured (it fills the disk caches and Vite's and tsx's compiled files), but its renders are
  // hashed with the others, so determinism covers one render more.
  for (let i = 0; i <= runs; i++) {
    const dir = resolve(outDir, id, `run-${i}`);
    mkdirSync(dir, { recursive: true });
    const result = await backend.render(sheets, dir, { workers, run: i, jobs, cgroup });
    records.push({ wallMs: result.wallMs, peakRssMb: result.peakRssMb, cgroupPeakMb: result.cgroupPeakMb, hashes: hashesOf(dir, sheets), result, dir, warmup: i === 0 });
    console.error(`  ${id} run ${i === 0 ? '0 (warm-up)' : `${i}/${runs}`}: ${(result.wallMs / 1000).toFixed(1)} s, peak ${result.peakRssMb} MB`);
    // The sets measured only for their numbers leave no files behind: the hashes are taken, and the artifact stays small.
    if (!keep) rmSync(dir, { recursive: true, force: true });
  }
  return { id, backend: backend.name, options: { workers: backend.name !== 'chromium' ? workers : undefined, jobs: backend.name === 'chromium' ? (jobs ?? null) : undefined }, records };
}

const medianOrNull = (values: Array<number | null | undefined>): number | null => {
  const present = values.filter((v): v is number => typeof v === 'number');
  return present.length ? round(median(present)) : null;
};

function summarize(series: Series, sheets: string[], typecheckMs: number | null = null) {
  const measured = series.records.filter((r) => !r.warmup);
  const sheetsReport: Record<string, { deterministic: boolean; pixelHash: string; renders: number; renderMs?: number; threads?: number[] }> = {};
  for (const sheet of sheets) {
    const pixelHashes = new Set(series.records.map((r) => `${r.hashes[sheet].pixels}|${r.hashes[sheet].atlas}`));
    const renderMs = medianOrNull(measured.map((r) => r.result.renderMs?.[sheet]));
    const threads = [...new Set(series.records.map((r) => r.result.threads?.[sheet]).filter((t): t is number => typeof t === 'number'))].sort((a, b) => a - b);
    sheetsReport[sheet] = {
      deterministic: pixelHashes.size === 1,
      pixelHash: series.records[0].hashes[sheet].pixels,
      renders: series.records.length,
      ...(renderMs !== null ? { renderMs } : {}),
      ...(threads.length ? { threads } : {}),
    };
  }
  const phaseNames = [...new Set(measured.flatMap((r) => Object.keys(r.result.phases ?? {})))];
  return {
    backend: series.backend,
    ...series.options,
    measuredRuns: measured.length,
    warmupRuns: 1,
    wallMs: Math.round(median(measured.map((r) => r.wallMs))),
    /** chromium: the same without the exporter's type check of the sample (about 2 s here, 8 s on a busy laptop), which no rasterizer does. */
    ...(series.backend === 'chromium' ? chromiumWalls(measured, typecheckMs) : {}),
    peakRssMb: round(median(measured.map((r) => r.peakRssMb))),
    cgroupPeakMb: medianOrNull(measured.map((r) => r.cgroupPeakMb)),
    ...(series.backend === 'chromium'
      ? { lanes: measured[0]?.result.lanes ?? null, phases: Object.fromEntries(phaseNames.map((p) => [p, Math.round(median(measured.map((r) => r.result.phases?.[p] ?? 0)))])) }
      : { startupMs: medianOrNull(measured.map((r) => r.result.startupMs)) }),
    /** Every render of every run, the warm-up included, hashed to the same pixels and atlas. */
    deterministic: Object.values(sheetsReport).every((s) => s.deterministic),
    renders: series.records.length,
    sheets: sheetsReport,
    runValues: series.records.map((r) => ({ warmup: r.warmup, wallMs: r.wallMs, peakRssMb: r.peakRssMb, cgroupPeakMb: r.cgroupPeakMb })),
  };
}

/**
 * Chromium's two walls. `wallMsWithoutTypecheck` is the export alone (it takes off a `typecheck` phase if an older exporter printed
 * one); `wallMsWithTypecheck` adds the separate type check step the harness timed, when it did.
 */
function chromiumWalls(measured: RunRecord[], typecheckMs: number | null) {
  const without = Math.round(median(measured.map((r) => r.wallMs - (r.result.phases?.typecheck ?? 0))));
  return {
    wallMsWithoutTypecheck: without,
    ...(typecheckMs !== null ? { typecheckMs, wallMsWithTypecheck: without + typecheckMs } : {}),
  };
}

/** Phase 1's direction of a sheet (D-24), kept for `--legacy-directions`: the painted direction is the sheets that draw with the draw API alone (the interface and the effects); the rest is 2.5D. */
const directionOf = (sheet: string): 'painted' | '2.5d' => (/^(ui|vfx)\//.test(sheet) ? 'painted' : '2.5d');

/** The numbers of one measured set, small enough to sit in `measurements`. */
function compact(series: Series, sheets: string[], typecheckMs: number | null = null) {
  const s = summarize(series, sheets, typecheckMs);
  return {
    wallMs: s.wallMs,
    ...('wallMsWithoutTypecheck' in s ? { wallMsWithoutTypecheck: s.wallMsWithoutTypecheck } : {}),
    ...('wallMsWithTypecheck' in s ? { typecheckMs: s.typecheckMs, wallMsWithTypecheck: s.wallMsWithTypecheck } : {}),
    peakRssMb: s.peakRssMb,
    cgroupPeakMb: s.cgroupPeakMb,
    deterministic: s.deterministic,
    renders: s.renders,
    measuredRuns: s.measuredRuns,
  };
}

async function main(): Promise<void> {
  const given = parse(process.argv.slice(2));
  const subjectName = given.get('--backend');
  if (!subjectName) fail('--backend is required (chromium or napi).');
  const referenceName = given.get('--compare');
  const out = given.get('--out');
  if (!out) fail('--out is required.');
  const outDir = resolve(ROOT, out);
  const whole = (flag: string, fallback: number) => {
    const value = given.has(flag) ? Number(given.get(flag)) : fallback;
    if (!Number.isInteger(value) || value < 1) fail(`${flag} must be a whole number of 1 or more.`);
    return value;
  };
  const runs = whole('--runs', 3);
  const workers = whole('--workers', 2);
  const requested = (given.get('--sheets') ?? DEFAULT_SHEETS.join(',')).trim();
  // `all` is every sheet of the sample, listed the way the exporter lists them (D-37: the whole project is what a backend switch changes).
  const sheets = requested === 'all' ? listSheets(resolve(ROOT, SAMPLE)) : requested.split(',').map((s) => s.trim()).filter(Boolean);
  if (!sheets.length) fail('--sheets names no sheet.');

  const subject = await backendNamed(subjectName);
  const reference = referenceName ? await backendNamed(referenceName) : undefined;
  const extras = await Promise.all((given.get('--also') ?? '').split(',').map((n) => n.trim()).filter(Boolean).map((n) => backendNamed(n)));

  let chromiumVersion: string | null = null;
  if ([subject, reference].some((b) => b?.name === 'chromium')) {
    const probe = await chromium.launch({ headless: true });
    chromiumVersion = probe.version();
    await probe.close();
  }
  const environment = environmentOf({ chromium: chromiumVersion, pinning: given.get('--pinning') ?? 'none', runner: given.get('--runner') ?? null });
  const cgroup = openCgroupPeak();

  console.error(`Spike: ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}, ${subject.name}${reference ? ` against ${reference.name}` : ''}, ${runs} measured run${runs === 1 ? '' : 's'} after a warm-up`);
  const series: Series[] = [];
  const subjectId = subject.name;
  series.push(await runSeries(subjectId, subject, sheets, runs, workers, undefined, outDir, cgroup));
  let referenceId: string | undefined;
  if (reference) {
    referenceId = reference.name === subject.name ? `${reference.name}-reference` : reference.name;
    series.push(await runSeries(referenceId, reference, sheets, runs, workers, undefined, outDir, cgroup));
  }
  for (const extra of extras) series.push(await runSeries(extra.name, extra, sheets, runs, workers, undefined, outDir, cgroup));
  if (given.has('--jobs-matrix') && [subject, reference].some((b) => b?.name === 'chromium')) {
    series.push(await runSeries('chromium-jobs2', (subject.name === 'chromium' ? subject : reference)!, sheets, runs, workers, 2, outDir, cgroup));
  }
  // The type check is a step of its own since 03-02, so Chromium's "with the type check" column is built here: `typecheck <project>`
  // timed cold (the stamp and the build info removed) once per measured run, and the median added to every Chromium set. Whatever
  // Chromium measures, the check does not change with the sheets, so the same figure serves the groups and the sheets.
  let typecheckMs: number | null = null;
  if ([subject, reference, ...extras].some((b) => b?.name === 'chromium')) {
    const times: number[] = [];
    for (let i = 0; i < runs; i++) {
      for (const file of ['typecheck.json', 'typecheck.tsbuildinfo']) rmSync(resolve(ROOT, SAMPLE, '.diorama', file), { force: true });
      const started = performance.now();
      execFileSync(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'typecheck', SAMPLE], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
      times.push(performance.now() - started);
      console.error(`  typecheck (cold) ${i + 1}/${runs}: ${(times[i] / 1000).toFixed(1)} s`);
    }
    typecheckMs = Math.round(median(times));
  }

  const measurements: Record<string, unknown> = {};
  if (given.has('--groups')) {
    const volumeRig = sheets.filter((sheet) => !/^(ui|vfx)\//.test(sheet));
    const painted = sheets.filter((sheet) => directionOf(sheet) === 'painted');
    const sets: Array<[string, string[]]> = [
      ...(volumeRig.length && volumeRig.length < sheets.length ? ([['volume-rig', volumeRig]] as Array<[string, string[]]>) : []),
      ...(given.has('--legacy-directions')
        ? ([...(painted.length ? [['painted', painted]] : []), ...(volumeRig.length ? [['2.5d', volumeRig]] : [])] as Array<[string, string[]]>)
        : []),
      ...sheets.map((sheet): [string, string[]] => [`sheet:${sheet}`, [sheet]]),
    ];
    const measured = [...new Set([subject, ...(reference ? [reference] : []), ...extras])];
    for (const [label, list] of sets) {
      const entry: Record<string, unknown> = { sheets: list };
      for (const backend of measured) {
        const set = await runSeries(`groups/${label.replace(/[^a-z0-9.]+/gi, '-')}/${backend.name}`, backend, list, runs, workers, undefined, outDir, cgroup, false);
        entry[backend.name] = compact(set, list, backend.name === 'chromium' ? typecheckMs : null);
      }
      measurements[label] = entry;
    }
  }
  cgroup.close();

  const backends = Object.fromEntries(series.map((s) => [s.id, summarize(s, sheets, s.backend === 'chromium' ? typecheckMs : null)]));
  // The whole list first, so `measurements` reads the same with or without --groups: every set, then each backend's numbers.
  const everything = { sheets, ...Object.fromEntries(series.map((s) => [s.id, compact(s, sheets, s.backend === 'chromium' ? typecheckMs : null)])) };

  // The comparison uses the last measured run of each side: every run of a deterministic backend holds the same pixels.
  const comparison: Record<string, unknown> = {};
  if (referenceId) {
    const lastOf = (id: string) => series.find((s) => s.id === id)!.records.at(-1)!.dir;
    const subjectDir = lastOf(subjectId);
    const referenceDir = lastOf(referenceId);
    for (const sheet of sheets) {
      const a = readFileSync(sheetFile(subjectDir, sheet, 'png'));
      const b = readFileSync(sheetFile(referenceDir, sheet, 'png'));
      const pixels = comparePng(a, b);
      const atlas = compareAtlas(sheetFile(subjectDir, sheet, 'json'), sheetFile(referenceDir, sheet, 'json'));
      // Left the Chromium render whichever backend is measured, so every image reads the same way.
      const chromiumFirst = reference?.name === 'chromium' && subject.name !== 'chromium';
      const image = chromiumFirst ? sideBySide(b, a) : sideBySide(a, b);
      const names = chromiumFirst ? [referenceId, subjectId] : [subjectId, referenceId];
      const imagePath = resolve(outDir, 'side-by-side', `${sheet}.png`);
      mkdirSync(dirname(imagePath), { recursive: true });
      writeFileSync(imagePath, image.png);
      comparison[sheet] = {
        ...pixels,
        atlasMatch: atlas.match,
        hasAtlas: atlas.hasAtlas,
        atlasMatchWithinTolerance: atlas.matchWithinTolerance,
        atlasMaxRelativeNumberDelta: atlas.maxRelativeNumberDelta,
        atlasDifferences: atlas.differences,
        sideBySide: `side-by-side/${sheet}.png`,
        sideBySideLayout: image.layout === 'row' ? `${names[0]} | ${names[1]} | differences (magenta)` : `${names[0]} over ${names[1]} over differences (magenta)`,
        sideBySideSize: `${image.width}x${image.height}`,
      };
    }
  }

  // Each further backend against the reference and against the subject: 0 differing pixels against the subject is the proof that
  // batching changes no pixel.
  const comparisonAlso: Record<string, Record<string, unknown>> = {};
  for (const extra of extras) {
    const extraDir = series.find((s) => s.id === extra.name)!.records.at(-1)!.dir;
    const subjectDir = series.find((s) => s.id === subjectId)!.records.at(-1)!.dir;
    const referenceDir = referenceId ? series.find((s) => s.id === referenceId)!.records.at(-1)!.dir : undefined;
    const entry: Record<string, unknown> = {};
    for (const sheet of sheets) {
      const mine = readFileSync(sheetFile(extraDir, sheet, 'png'));
      const pick = (c: ReturnType<typeof comparePng>) => ({ differingPixels: c.differingPixels, maxDelta: c.maxDelta, sizeMismatch: c.sizeMismatch, hashA: c.hashA, hashB: c.hashB });
      entry[sheet] = {
        [`vs ${subjectId}`]: { ...pick(comparePng(mine, readFileSync(sheetFile(subjectDir, sheet, 'png')))), atlasMatch: compareAtlas(sheetFile(extraDir, sheet, 'json'), sheetFile(subjectDir, sheet, 'json')).match },
        ...(referenceDir ? { [`vs ${referenceId}`]: { ...pick(comparePng(mine, readFileSync(sheetFile(referenceDir, sheet, 'png')))), atlasMatch: compareAtlas(sheetFile(extraDir, sheet, 'json'), sheetFile(referenceDir, sheet, 'json')).match } } : {}),
      };
    }
    comparisonAlso[extra.name] = entry;
  }

  const report = {
    schema: 1,
    createdAt: new Date().toISOString(),
    sheets,
    runs,
    subject: subjectId,
    reference: referenceId ?? null,
    environment,
    backends,
    measurements: { all: everything, ...measurements },
    comparison,
    comparisonAlso,
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');

  // A table for the log (the report has everything).
  console.log('\nBackends (median of the measured runs)');
  for (const [id, b] of Object.entries(backends)) {
    console.log(`  ${id.padEnd(18)} wall ${(b.wallMs / 1000).toFixed(1).padStart(6)} s   peak RSS ${String(b.peakRssMb).padStart(8)} MB   deterministic ${b.deterministic} (${b.renders} renders)`);
  }
  if (referenceId) {
    console.log('\nSheets: differing pixels, share of drawn pixels, largest channel delta');
    for (const sheet of sheets) {
      const c = comparison[sheet] as ReturnType<typeof comparePng> & { atlasMatch: boolean; atlasMatchWithinTolerance: boolean };
      console.log(`  ${sheet.padEnd(26)} ${c.sizeMismatch ? `SIZE ${c.sizeA} vs ${c.sizeB}` : `${String(c.differingPixels).padStart(8)} px  ${(c.differingOfDrawnShare * 100).toFixed(3).padStart(8)} %  max ${String(c.maxDelta).padStart(3)}`}  atlas ${c.atlasMatch ? 'same' : c.atlasMatchWithinTolerance ? 'same up to float noise' : 'DIFFERENT'}`);
    }
  }
  console.log(`\nReport: ${resolve(outDir, 'report.json')}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(`Error: ${(error as Error).message}`);
    process.exit(1);
  },
);
