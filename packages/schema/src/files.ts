/**
 * The other JSON files Diorama reads, strictly: the exports manifest and the example lock, an outfit and a scene saved from
 * the viewer, the import map of a game page, the files the scripts keep (the trim proof, a bench report) and, loosely,
 * npm's own `package.json`, which is not a Diorama format.
 */

import { z } from 'zod';

const str = z.string();
const num = z.number();

/** One sheet's hashes (`apps/cli/sheet-hash.ts`): the decoded pixels, the canonical atlas (null without one) and `<w>x<h>`. */
const sheetHash = z.strictObject({ pixels: str, atlas: str.nullable(), size: str });

/**
 * `tests/gate/exports-manifest.json`: named sets of sheets, each with its hashes. Version 1 is a record of sheets per set; version 2
 * gives each set its `sheets`. Every set is comparable only on the manifest's own `platform`; a version 2 file written when some sets
 * recorded a `platform` of their own (`any`) still reads, and the tool that reads it ignores that field and does not write it back.
 */
export const manifestSchema = z.discriminatedUnion('version', [
  z.strictObject({
    version: z.literal(1),
    /** `<platform>-<arch>` of the machine that hashed the sheets. */
    platform: str,
    sets: z.record(str, z.record(str, sheetHash)),
  }),
  z.strictObject({
    version: z.literal(2),
    /** `<platform>-<arch>` of the machine that hashed the sheets: the platform every set is compared on. */
    platform: str,
    sets: z.record(str, z.strictObject({ platform: str.optional(), sheets: z.record(str, sheetHash) })),
  }),
]);

/** A manifest file as it is read: version 1 or 2. */
export type ManifestFile = z.infer<typeof manifestSchema>;

/** The run that holds the example lock (`apps/cli/lock.ts`). */
export const lockSchema = z.strictObject({ pid: z.number().int(), startedAt: str, command: str });

/** An outfit as data (`OutfitData` of `@diorama/rig`): parts and materials by id and name, as the viewer's customizer saves it. */
export const outfitSchema = z.strictObject({
  base: str.optional(),
  materials: z.record(str, str),
  pieces: z.array(
    z.strictObject({
      part: str,
      slot: str,
      side: z.union([z.literal(-1), z.literal(1)]).optional(),
      options: z.record(str, z.unknown()).optional(),
      materials: z.record(str, str).optional(),
      id: str.optional(),
      on: str.optional(),
      hidden: z.boolean().optional(),
    }),
  ),
});

/** A scene as data (`SceneData` of `@diorama/volume`), as the viewer's scene painter saves it. */
export const sceneSchema = z.strictObject({
  cols: num,
  rows: num,
  floor: z.array(z.array(str.nullable())),
  walls: z.array(
    z.array(
      z
        .union([str, z.strictObject({ piece: str, variant: num.optional(), height: z.union([num, str]).optional(), options: z.record(str, z.unknown()).optional() })])
        .nullable(),
    ),
  ),
  props: z.array(
    z.strictObject({
      piece: str,
      col: num,
      row: num,
      dir: num.optional(),
      variant: num.optional(),
      state: str.optional(),
      edge: z.enum(['N', 'W']).optional(),
      options: z.record(str, z.unknown()).optional(),
    }),
  ),
  materials: z.record(str, str).optional(),
  options: z.record(str, z.record(str, z.unknown())).optional(),
  figures: z.array(z.strictObject({ col: num, row: num })).optional(),
});

/** The import map of a game's page (`<script type="importmap">`): names to urls, urls per scope, and hashes. */
export const importMapSchema = z.strictObject({
  imports: z.record(str, str).optional(),
  scopes: z.record(str, z.record(str, str)).optional(),
  integrity: z.record(str, str).optional(),
});

/** What `scripts/trim-proof.ts` saves before a trim: every sheet's hashes, and the coverage classes the sheets fill. */
export const trimProofSchema = z.strictObject({ sheets: z.record(str, sheetHash), classes: z.array(str) });

const perfTarget = z.strictObject({
  max: num.optional(),
  minSpeedup: num.optional(),
  unit: str,
  measuredBy: str.nullable(),
  /** The stretch goal, when there is one; it is reported, not enforced. */
  stretch: num.optional(),
  note: str.optional(),
});
const benchPhases = z.strictObject({ typecheck: num, server: num, browser: num, render: num, write: num });
/**
 * `typecheckCachedMs` is the type check answered from its stamp, `exportWithTypecheckMs` the export plus the cold type check (what the export
 * cost when it type checked first); both are from the run that split the type check out of the export, so an older report has neither.
 */
const benchRun = z.strictObject({ wallMs: num, phases: benchPhases, peakRssMb: num, cgroupPeakMb: num.nullable(), lanes: num.nullable(), typecheckCachedMs: num.optional(), exportWithTypecheckMs: num.optional() });
const benchSeries = z.strictObject({
  lanes: num.nullable(),
  runs: num,
  dropped: num,
  wallMs: num,
  phases: benchPhases,
  peakRssMb: num,
  cgroupPeakMb: num.nullable(),
  typecheckCachedMs: num.optional(),
  exportWithTypecheckMs: num.optional(),
  runValues: z.array(benchRun),
});
const benchViewerEntry = z.strictObject({ project: str, assets: num, heapMb: num, rssMb: num });
const benchList = z.strictObject({ project: str, command: str, assets: num });

/**
 * Any JSON value. For the code that hashes or compares documents without reading a field of them (the sheet hashes, the
 * export comparison): it only needs the text to be JSON, and says `schema.not-json` or `schema.empty` when it is not.
 */
export const jsonValueSchema = z.json();

/** One line `apps/cli/export.ts --timings` prints on stderr: the phase and how long it took. The export runs no type check, so it times none. */
export const benchTimingSchema = z.strictObject({ timing: z.enum(['server', 'browser', 'render', 'write']), ms: num });

/**
 * The approved targets of Phase 3 (`docs/perf/targets.json`, REND-05): per scenario, each metric with the bound it must meet, in which unit, and
 * where `scripts/bench.ts` reads it from (`measuredBy`, a path into its report; null when the bench does not measure it yet). `max` is an upper
 * bound; `minSpeedup` a lower bound on a ratio.
 */
export const perfTargetsSchema = z.strictObject({
  schema: z.literal(1),
  /** Who approved the numbers, and when. */
  approved: z.strictObject({ by: str, on: str }),
  /** The project, and the conditions every figure is judged under. */
  project: str,
  condition: str,
  /** The baseline file the numbers come from. */
  baseline: str,
  /** Free text: what each scenario means and how the targets are used. */
  notes: z.array(str),
  scenarios: z.strictObject({
    A: z.strictObject({ description: str, metrics: z.record(str, perfTarget) }),
    B: z.strictObject({ description: str, metrics: z.record(str, perfTarget) }),
  }),
});

export type PerfTargets = z.infer<typeof perfTargetsSchema>;

/** A report of `scripts/bench.ts` (`docs/perf/baseline.json` is one): where it ran, the export series and, with `--viewer`, the viewer's memory. */
export const benchReportSchema = z.strictObject({
  schema: z.literal(1),
  createdAt: str,
  project: str,
  runs: num,
  dropped: num,
  medianOf: num,
  environment: z.strictObject({
    platform: str,
    arch: str,
    cpuModel: str.nullable(),
    availableParallelism: num,
    node: str,
    chromium: str,
    playwright: str,
    gitSha: str.nullable(),
    pinning: str,
    runner: str.nullable(),
    cpusetEffective: str.nullable(),
    memoryMax: str.nullable(),
    cgroupPeakReset: z.boolean(),
  }),
  export: z.strictObject({ default: benchSeries, jobs2: benchSeries.optional() }),
  viewer: z.strictObject({ sample: benchViewerEntry, 'synthetic-1000': benchViewerEntry }).optional(),
  viewerLists: z.strictObject({ sample: benchList, 'synthetic-1000': benchList, measured: str }).optional(),
});

/**
 * npm's `package.json`, the one file read here that is not a Diorama format: it has fields of npm's own, so it is read
 * loosely and only the ones Diorama's scripts look at are typed (the engine range, the version and the dependencies).
 */
export const packageEnginesSchema = z.looseObject({
  version: str.optional(),
  engines: z.looseObject({ node: str.optional() }).optional(),
  dependencies: z.record(str, str).optional(),
  devDependencies: z.record(str, str).optional(),
});
