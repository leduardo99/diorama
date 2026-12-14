/**
 * The automatic half of the rasterizer decision. Two rules read the spike's `report.json`:
 *
 *   --rule d22  (default) Phase 1's record (FND-08, D-22..D-25): for each direction, whether `@napi-rs/canvas` met the measurable
 *               conditions of D-22 against warm Chromium. Kept so the Phase 1 report still prints what the decision document says.
 *   --rule d37  Phase 3's volume re-measure (REND-05, D-37): one direction, so one set, `all`, every sheet of the project. napi
 *               qualifies only if it is at least 1.0x as fast as warm Chromium both on the export alone and on the export plus the
 *               type check (a step of its own since 03-02), uses less peak RSS, and is deterministic on linux-x64. It prints one line,
 *               `Volume backend verdict: switch` or `Volume backend verdict: undecided`; the maintainer picks `simplify` or `stay`
 *               from an undecided one (D-16, D-25).
 *
 * The pixel judgement is the person's and is not computed here; this script only prints the numbers that inform it.
 *
 *   tsx scripts/spike-rasterizer/decide.ts --report <report.json> [--rule <d22|d37>] [--table] [--images <dir>]
 *
 *   --report <file>  The `report.json` of the `spike-report` artifact (workflow `Rasterizer spike`).
 *   --rule <name>    d22 (default) or d37, above.
 *   --table          Also print the per-backend and per-sheet tables as Markdown, ready for docs/perf/rasterizer-decision.md.
 *   --images <dir>   Copy the full-size side-by-side images of the report into <dir>, one flat file per sheet
 *                    (`characters/guard/walk` becomes `characters-guard-walk.png`), and print the names.
 *
 * D-22: napi replaces Chromium for a direction only if it is at least 1.5x faster in wall time AND lower in peak RSS on the
 * pinned 2-core container AND deterministic across runs and workers on linux-x64. D-24: each direction on its own. D-25: the
 * verdict is a recommendation for Phase 3; nothing switches. Painted is the sheets of `ui/` and `vfx/`, 2.5D is the rest.
 *
 * Wall time: Chromium's wall includes the exporter's type check of the project, which no rasterizer does. The verdict uses the
 * stricter ratio, the one without the type check, so the call never leans on a cost napi would also have to pay elsewhere.
 * Both ratios are printed.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const SPEED_NEEDED = 1.5;
/** D-37: with one direction there is no room for a speed bar of Phase 1's size; napi must simply not be slower, with and without the type check. */
const SPEED_NEEDED_VOLUME = 1.0;

interface BackendSet {
  wallMs: number;
  wallMsWithoutTypecheck?: number;
  /** Chromium, reports of 03-09 on: the cold `typecheck` step timed beside the export, and the export plus it. */
  typecheckMs?: number;
  wallMsWithTypecheck?: number;
  peakRssMb: number;
  deterministic: boolean;
}

interface Measurement {
  sheets: string[];
  napi: BackendSet;
  chromium: BackendSet;
}

interface Comparison {
  sizeA: string;
  differingPixels: number;
  differingShare: number;
  differingOfDrawnShare: number;
  maxDelta: number;
  atlasMatch: boolean;
  atlasMatchWithinTolerance: boolean;
  sideBySide: string;
  sideBySideLayout: string;
}

interface Report {
  environment: Record<string, unknown> & { platform: string; arch: string };
  sheets: string[];
  measurements: Record<string, Measurement>;
  comparison: Record<string, Comparison>;
}

type Rule = 'd22' | 'd37';

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
}

function parse(argv: string[]): Map<string, string> {
  const given = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--table') given.set(arg, 'true');
    else if (arg === '--report' || arg === '--images' || arg === '--rule') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) fail(`${arg} needs a value.`);
      given.set(arg, value);
    } else fail(`unknown option "${arg}". The usage is at the top of scripts/spike-rasterizer/decide.ts.`);
  }
  return given;
}

export const DIRECTIONS = ['painted', '2.5d'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** The direction of a sheet (D-24): `ui/` and `vfx/` are painted, everything else is volume or rig (2.5D). */
export function directionOf(sheet: string): Direction {
  return sheet.startsWith('ui/') || sheet.startsWith('vfx/') ? 'painted' : '2.5d';
}

export const flatName = (sheet: string): string => `${sheet.replace(/\//g, '-')}.png`;

const ratio = (chromium: number, napi: number): number => (napi === 0 ? Infinity : chromium / napi);
const x = (value: number): string => `${value.toFixed(value >= 10 ? 1 : 2)}x`;
const ms = (value: number): string => String(Math.round(value));

export interface Verdict {
  /** Chromium's wall (with the type check, where the report has it) over napi's. */
  speed: number;
  speedWithoutTypecheck: number;
  speedMet: boolean;
  memoryLower: boolean;
  deterministic: boolean;
  met: boolean;
}

/** The three measurable conditions of D-22 for one set of sheets. `linux` is false when the report was not made on linux-x64. */
export function evaluate(set: Measurement, linux: boolean, needed = SPEED_NEEDED): Verdict {
  // A Phase 1 report: `wallMs` already holds the exporter's own type check. A report of 03-09 on: `wallMs` is the export alone, and
  // the type check the harness timed beside it is added.
  const speed = ratio(set.chromium.wallMsWithTypecheck ?? set.chromium.wallMs, set.napi.wallMs);
  const speedWithoutTypecheck = ratio(set.chromium.wallMsWithoutTypecheck ?? set.chromium.wallMs, set.napi.wallMs);
  const speedMet = Math.min(speed, speedWithoutTypecheck) >= needed;
  const memoryLower = set.napi.peakRssMb < set.chromium.peakRssMb;
  const deterministic = set.napi.deterministic && linux;
  return { speed, speedWithoutTypecheck, speedMet, memoryLower, deterministic, met: speedMet && memoryLower && deterministic };
}

function readReport(path: string): Report {
  if (!existsSync(path)) fail(`${path} does not exist.`);
  const report = JSON.parse(readFileSync(path, 'utf8')) as Report;
  if (!report.measurements || !report.comparison || !report.environment) fail(`${path} is not a spike report (no measurements, comparison or environment).`);
  return report;
}

function directionLines(report: Report, direction: Direction, linux: boolean): string[] {
  const set = report.measurements[direction];
  if (!set) fail(`the report has no measurements for "${direction}" (run the spike with --groups).`);
  const verdict = evaluate(set, linux);
  const lines = [
    `${direction}: ${set.sheets.join(', ')}`,
    `  speed: ${x(verdict.speed)} with the exporter's type check, ${x(verdict.speedWithoutTypecheck)} without it (needs >= ${SPEED_NEEDED})`,
    `  memory: ${verdict.memoryLower ? 'lower' : 'higher'} (napi ${set.napi.peakRssMb} MB, chromium ${set.chromium.peakRssMb} MB)`,
    `  deterministic: ${verdict.deterministic ? 'yes' : 'no'} (napi ${set.napi.deterministic ? 'yes' : 'no'}, chromium ${set.chromium.deterministic ? 'yes' : 'no'}, ${linux ? 'linux-x64' : `not linux-x64: ${report.environment.platform}-${report.environment.arch}`})`,
    `  automatic conditions: ${verdict.met ? 'met' : 'not met'}`,
  ];
  for (const sheet of set.sheets) {
    const own = report.measurements[`sheet:${sheet}`];
    if (!own) continue;
    const v = evaluate(own, linux);
    lines.push(`    ${sheet}: speed ${x(v.speed)} (${x(v.speedWithoutTypecheck)} without type check), memory ${v.memoryLower ? 'lower' : 'higher'}, deterministic ${v.deterministic ? 'yes' : 'no'}`);
  }
  return lines;
}

/** The D-37 lines: the whole-project set first, then `volume-rig` for information, then each sheet; the verdict line closes them. */
function volumeLines(report: Report, linux: boolean): string[] {
  const all = report.measurements['all'];
  if (!all) fail('the report has no `all` set (run the spike with --sheets all).');
  const line = (label: string, set: Measurement): string[] => {
    const v = evaluate(set, linux, SPEED_NEEDED_VOLUME);
    const c = set.chromium;
    return [
      `${label}: ${set.sheets.length} sheet${set.sheets.length === 1 ? '' : 's'}`,
      `  speed: ${x(v.speedWithoutTypecheck)} on the export alone (napi ${ms(set.napi.wallMs)} ms, chromium ${ms(c.wallMsWithoutTypecheck ?? c.wallMs)} ms), ${x(v.speed)} with the type check${c.typecheckMs !== undefined ? ` (+${ms(c.typecheckMs)} ms)` : ' (the report has none)'} (needs >= ${SPEED_NEEDED_VOLUME} in both)`,
      `  memory: ${v.memoryLower ? 'lower' : 'higher'} (napi ${set.napi.peakRssMb} MB, chromium ${c.peakRssMb} MB)`,
      `  deterministic: ${v.deterministic ? 'yes' : 'no'} (napi ${set.napi.deterministic ? 'yes' : 'no'}, chromium ${c.deterministic ? 'yes' : 'no'}, ${linux ? 'linux-x64' : `not linux-x64: ${report.environment.platform}-${report.environment.arch}`})`,
      `  automatic conditions: ${v.met ? 'met' : 'not met'}`,
    ];
  };
  const out = line('all', all);
  const volumeRig = report.measurements['volume-rig'];
  if (volumeRig) out.push(...line('volume-rig (for information)', volumeRig));
  for (const sheet of report.sheets) {
    const own = report.measurements[`sheet:${sheet}`];
    if (!own) continue;
    const v = evaluate(own, linux, SPEED_NEEDED_VOLUME);
    out.push(`    ${sheet}: speed ${x(v.speedWithoutTypecheck)} (${x(v.speed)} with type check), memory ${v.memoryLower ? 'lower' : 'higher'}, deterministic ${v.deterministic ? 'yes' : 'no'}`);
  }
  const verdict = evaluate(all, linux, SPEED_NEEDED_VOLUME);
  out.push(`binding ratio: ${x(Math.min(verdict.speed, verdict.speedWithoutTypecheck))} (the smaller of the two, against ${SPEED_NEEDED_VOLUME})`);
  out.push(`Volume backend verdict: ${verdict.met ? 'switch' : 'undecided'}`);
  return out;
}

function tables(report: Report, rule: Rule): string[] {
  const keys = rule === 'd37' ? ['all', 'volume-rig'] : ['painted', '2.5d'];
  const out: string[] = [];
  out.push('| Set | Sheets | napi wall (ms) | Chromium export alone (ms) | Chromium export plus type check (ms) | Speed, export alone | Speed with type check | napi RSS / Chromium RSS (MB) | Deterministic (napi / Chromium) |');
  out.push('| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- | :--- |');
  for (const key of [...keys, ...report.sheets.map((s) => `sheet:${s}`)]) {
    const set = report.measurements[key];
    if (!set) continue;
    const v = evaluate(set, true);
    const name = key.startsWith('sheet:') ? `\`${key.slice(6)}\`` : key === 'painted' ? 'painted' : key === '2.5d' ? '2.5D' : key;
    const sheets = key.startsWith('sheet:') ? '1' : String(set.sheets.length);
    out.push(
      `| ${name} | ${sheets} | ${ms(set.napi.wallMs)} | ${ms(set.chromium.wallMsWithoutTypecheck ?? set.chromium.wallMs)} | ${ms(set.chromium.wallMsWithTypecheck ?? set.chromium.wallMs)} | ${x(v.speedWithoutTypecheck)} | ${x(v.speed)} | ${set.napi.peakRssMb} / ${set.chromium.peakRssMb} | ${set.napi.deterministic ? 'yes' : 'no'} / ${set.chromium.deterministic ? 'yes' : 'no'} |`,
    );
  }
  out.push('');
  out.push(`| Sheet | ${rule === 'd22' ? 'Direction | ' : ''}Size | Differing pixels | Share of the sheet | Share of drawn pixels | Max channel delta | Atlas | Side by side |`);
  out.push(`| :--- | ${rule === 'd22' ? ':--- | ' : ''}:--- | ---: | ---: | ---: | ---: | :--- | :--- |`);
  for (const sheet of report.sheets) {
    const c = report.comparison[sheet];
    if (!c) continue;
    const atlas = c.atlasMatch ? 'identical' : c.atlasMatchWithinTolerance ? 'float noise only' : 'differs';
    const pct = (value: number): string => (value === 0 ? '0' : `${(value * 100).toPrecision(2)}%`);
    out.push(
      `| \`${sheet}\` | ${rule === 'd22' ? `${directionOf(sheet) === 'painted' ? 'painted' : '2.5D'} | ` : ''}${c.sizeA} | ${c.differingPixels} | ${pct(c.differingShare)} | ${pct(c.differingOfDrawnShare)} | ${c.maxDelta} | ${atlas} | [${flatName(sheet)}](rasterizer-spike/${flatName(sheet)}) |`,
    );
  }
  return out;
}

function main(): void {
  const given = parse(process.argv.slice(2));
  const reportPath = given.get('--report');
  if (!reportPath) fail('--report <file> is required. The usage is at the top of scripts/spike-rasterizer/decide.ts.');
  const report = readReport(resolve(reportPath));
  const linux = report.environment.platform === 'linux' && report.environment.arch === 'x64';
  const rule = given.get('--rule') ?? 'd22';
  if (rule !== 'd22' && rule !== 'd37') fail(`--rule is d22 or d37, not "${rule}".`);
  if (rule === 'd37') console.log(volumeLines(report, linux).join('\n'));
  else for (const direction of DIRECTIONS) console.log(directionLines(report, direction, linux).join('\n'));
  if (given.has('--table')) console.log(`\n${tables(report, rule).join('\n')}`);
  const images = given.get('--images');
  if (images) {
    const target = resolve(images);
    mkdirSync(target, { recursive: true });
    for (const sheet of report.sheets) {
      const from = join(dirname(resolve(reportPath)), report.comparison[sheet].sideBySide);
      if (!existsSync(from)) fail(`the side-by-side image of ${sheet} is missing: ${from}`);
      copyFileSync(from, join(target, flatName(sheet)));
      console.log(`image: ${join(target, flatName(sheet))}`);
    }
  }
}

main();
