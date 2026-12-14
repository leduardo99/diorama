# Phase 1 performance baseline

What an export and the viewer cost on the target machine, 2 cores and 12 GB, measured at the end of Phase 1 on its final
`main`, before any backend change (the rasterizer decision of this phase (pull request #121) switches
nothing). The machine-readable numbers are in [baseline.json](baseline.json), a copy of
[history/phase-01-end.json](history/phase-01-end.json); this page reads them. The run from the start of the phase is kept
in [history/phase-01-start.json](history/phase-01-start.json) and compared in [History](#history). Phase 3 (REND-05) sets
its targets against this file and Phase 5 (REND-06) measures the viewer's two lists below against it. The 20% warning of
the `Bench` workflow compares with `baseline.json`, so from now on with the end-of-phase numbers.

## How it was measured

| | |
| :--- | :--- |
| Date | 2026-12-10 (19:53 UTC) |
| Run | https://github.com/leduardo99/diorama/actions/runs/48633238096 (workflow `Bench`, run by hand on `main`) |
| Commit | `f8724e79e7dca0f9552b50274bebfdcf533d269b`, the `main` that closes Phase 1 (strict schemas, the local API guard, the workspace sandbox and the workspace packages all merged) |
| Runner | `ubuntu-latest`, image ubuntu26 20261129.15.1, AMD EPYC 7763 64-Core Processor |
| Pinning | container: `docker run --cpuset-cpus=0,1 --memory=12g --memory-swap=12g --ipc=host` on `node:26-bookworm@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255` (see [ci-environment.md](ci-environment.md)); `availableParallelism` 2, cpuset 0-1, `memory.max` 12884901888 |
| Versions | Node v26.15.0, Playwright 1.63.0, Chromium 153.0.8010.12 |
| Project | the trimmed sample, 45 sheets (`npm run export:sample`) |
| Runs | 6 per row, the first dropped: every figure is the **median of 5** |

Each run removes the project's `assets/` and runs `node --import tsx apps/cli/export.ts <project> --timings --no-cache` (the benchmark measures drawing, never the render cache). Wall time
is the whole process. Peak RSS is the highest sum of the resident memory of the exporter, Vite and every Chromium
process, sampled every 100 ms; a page shared by two processes counts twice, so it reads high against what the kernel
holds. The cgroup peak is the kernel's `memory.peak` of the container: it cannot be reset there, so it is the highest
value since the container started (the first row's value is the first row's own peak; the second row's is the larger of
the two, not the second row's alone).

## Export

The official figures use the exporter's default lane count, which on 2 cores is 1 (one per core, less one). `--jobs 2`
is the second row.

| Lanes | Wall time | Peak RSS (process tree) | cgroup peak |
| :--- | ---: | ---: | ---: |
| default (1) | 45.4 s | 1839 MB | 2265 MB |
| `--jobs 2` | 39.1 s | 2438 MB | 2265 MB (since container start) |

Wall time per phase, in ms. Type check, server and browser are wall time; render and write add up the sheets'
times across lanes, so with 2 lanes they exceed the wall time. Render is a sheet's import and draw in the page;
write is the screenshot, the atlas and the files.

| Lanes | Type check | Dev server start | Browser launch | Render | Write |
| :--- | ---: | ---: | ---: | ---: | ---: |
| default (1) | 4977 | 738 | 171 | 28871 | 8843 |
| `--jobs 2` | 5003 | 748 | 170 | 50454 | 11884 |

**Lane cost.** The render pool (`apps/cli/render/pool.ts`, REND-04) caps the lanes by memory at `LANE_MB.chromium` per lane, 600 MB: the
peak RSS at 2 lanes less the peak at 1, 2438 MB less 1839 MB = 599 MB, rounded up to 50 MB. That sum counts a page shared by two
processes twice, so it reads high and the cap errs towards fewer lanes. Other measures of the same step: the earlier bench of the
pull request that added this baseline had 2055 MB against 1839 MB (216 MB), and the Phase 3 re-measure (plan 03-09, a different
runner CPU) had 2126 MB against 1769 MB (357 MB); the largest is used, so a small machine is never over-committed. The memory
budget is the container's limit or the machine's memory, less 1024 MB for the exporter, so on the pinned 12 GB container it allows
18 lanes and the cores (1 lane on 2 cores) decide.

The five kept runs of each row were within 3% of each other (default 45.1 to 45.6 s, `--jobs 2` 38.9 to 40.1 s). The
first run of the default row was slower (48.5 s) and is dropped; the first `--jobs 2` run (39.6 s) was not.

## Viewer memory

The JS heap is read through the Chrome DevTools Protocol after a forced garbage collection (`HeapProfiler.collectGarbage`,
`Performance.getMetrics`, `JSHeapUsedSize`); the RSS is that of the browser's whole process tree. Each figure is the median of
3 fresh Chromium launches, after the list's asset cards have rendered and their images have loaded. The asset list is
virtualized, so the heap barely grows with the list: the cost of 1000 assets shows in the catalog the server sends, not here.

| List | Assets | JS heap | Browser RSS |
| :--- | ---: | ---: | ---: |
| sample | 45 | 26.5 MB | 734 MB |
| synthetic-1000 | 1000 | 27.4 MB | 598 MB |

Rebuild each list:

- `sample`: `npm run example` copies the sample into `projects/soulkeeper` and exports it there.
- `synthetic-1000`: `npx tsx scripts/synthetic-assets.ts --count 1000 --out projects/bench-1000`; the output is byte-identical on every run.

## History

The start-of-phase run ([history/phase-01-start.json](history/phase-01-start.json), `Bench` run
[48435973607](https://github.com/leduardo99/diorama/actions/runs/48435973607), commit `78e5d823f224`, before the package
move) and the end-of-phase run ([history/phase-01-end.json](history/phase-01-end.json), `Bench` run
[48633238096](https://github.com/leduardo99/diorama/actions/runs/48633238096), commit `f8724e79e7dc`, the final Phase 1
`main`). Both ran in the same pinned container on the same CPU model (AMD EPYC 7763), so the two compare directly.
Medians of 5 kept runs.

| | Start of Phase 1 | End of Phase 1 | Change |
| :--- | ---: | ---: | ---: |
| Export wall time, default (1 lane) | 46.3 s | 45.4 s | -2.1% |
| Export wall time, `--jobs 2` | 39.7 s | 39.1 s | -1.5% |
| Peak RSS, default | 1849 MB | 1839 MB | -0.6% |
| Peak RSS, `--jobs 2` | 2463 MB | 2438 MB | -1.0% |
| Type check (default) | 5059 ms | 4977 ms | -1.6% |
| Dev server start (default) | 867 ms | 738 ms | -14.9% |
| Browser launch (default) | 195 ms | 171 ms | -12.3% |
| Render (default) | 29451 ms | 28871 ms | -2.0% |
| Write (default) | 8957 ms | 8843 ms | -1.3% |
| Viewer, sample (45): JS heap / browser RSS | 25.7 MB / 731 MB | 26.5 MB / 734 MB | +3.1% / +0.4% |
| Viewer, synthetic-1000: JS heap / browser RSS | 26.6 MB / 595 MB | 27.4 MB / 598 MB | +3.0% / +0.5% |

No figure moved by more than 20% (the largest are the dev server start, 129 ms faster, and the browser launch, 24 ms
faster, both small absolute times), so the work of Phase 1 (schemas, the API guard, the workspace sandbox, the package
move) did not cost export or viewer performance.

## Phase 3 targets

The REND-05 targets of Phase 3 are in [targets.json](targets.json), approved by the maintainer on 2026-12-14 and read by
`npx tsx scripts/bench.ts --targets docs/perf/targets.json --scenario <A|B>`, which prints each measured metric against its
target. They are judged on the sample, cold with `--no-cache`, in the default lane of the pinned container, in a same-run A/B
against `main`, because the runner's CPU alone moves wall time by up to 33%.

| Metric | Baseline | Scenario A (volume stays on Chromium) | Scenario B (volume on napi) |
| :--- | ---: | ---: | ---: |
| Wall time | 45.4 s | at most 40 s | at most 32 s (stretch 26 s) |
| Peak RSS | 1839 MB | at most 1700 MB | at most 1300 MB (stretch 1000 MB) |
| Re-export, nothing changed | not measured | at most 3 s | at most 3 s |
| Re-export, one sheet changed | not measured | at most 5 s | at most 5 s |
| Type check answered from its stamp | 4977 ms cold | at most 0.3 s | at most 0.3 s |
| Pool start | not measured | `poolStartMs` on the pool line of `--timings` (03-41) | the same |

**Scenario A applies.** The volume re-measure (plan 03-09, [rasterizer-decision.md](rasterizer-decision.md), 2026-12-14) found
`@napi-rs/canvas` 0.67x as fast as warm Chromium on the whole sample where 1.0x was needed, so volume stays on Chromium and
Scenario B is not pursued. On that run (a different runner CPU from the baseline's, so indicative) Chromium's export alone took
32.5 s at 1769 MB, and 38.0 s with the cold type check; the end-of-phase run (03-14) judges the targets.

Scenario A's 40 s rests on the
work of the phase that follows this table (03-10, 03-12 and 03-41), not on bounds culling: 03-04 was dropped, because it changed
pixels and saves only about 5% of the segments. Taking the type check out of the export alone gives about 40.4 s (45.4 s less
4977 ms), so the target is proven at the end of the phase (03-14). There is no painted target: Diorama makes 2.5D assets only.

Since the type check left the export (REND-03), the bench measures it as a step of its own and keeps its `typecheck` key, so the
comparison with the baseline above still holds: `export.default.wallMs` is the export alone, and `export.default.exportWithTypecheckMs`
is that plus the cold type check, which is what the baseline's wall time is. `export.default.typecheckCachedMs` is the type check
answered from its stamp.

## Runner differences

A hosted runner is one of several CPUs, and the CPU moves the wall time more than the 20% threshold. This baseline ran on an
AMD EPYC 7763. The bench of the pull request that added it (4 runs) ran on an AMD EPYC 9V45 and took 31.2 s with the default
lanes, 33% less than the 46.3 s here, with a similar peak RSS (2055 MB, 11% more). So a warning against this baseline is a
hint to look at the run's CPU model in its `bench-report` before it is a reason to look at the change: a faster runner can
hide a slowdown, and a slower one can show one that is not there.

## Reading it and rerunning it

Every pull request that can change an export or the viewer runs the `Bench` workflow in the same container and compares
export wall time and peak RSS with [baseline.json](baseline.json): a result more than 20% worse is annotated as a warning,
never a failure. Pull requests use 4 runs (median of 3), so their numbers are noisier than these. To measure again on
your own machine: `npx tsx scripts/bench.ts --runs 6 --viewer --jobs-matrix`; a laptop has more cores, so the default
lane count and every number will differ from this file. To make a new baseline, run the workflow by hand on the branch
(`gh workflow run bench.yml --ref <branch>`), download the `bench-report` artifact, keep the old `baseline.json` under
`history/` and commit the new report as `baseline.json` and as `history/<phase>-end.json`.
