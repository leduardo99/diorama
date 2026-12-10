# Phase 1 performance baseline

What an export and the viewer cost on the target machine, 2 cores and 12 GB, measured before any backend change and
before the package move. The machine-readable numbers are in [baseline.json](baseline.json); this page reads them.
Phase 3 (REND-05) sets its targets against this file and Phase 5 (REND-06) measures the viewer's two lists below
against it.

## How it was measured

| | |
| :--- | :--- |
| Date | 2026-12-10 |
| Run | https://github.com/leduardo99/diorama/actions/runs/48435973607 (workflow `Bench`, run by hand) |
| Commit | `78e5d823f224b76887b28884d8f28b95638fceeb` (the code of `scripts/bench.ts` that produced it) |
| Runner | `ubuntu-latest`, image ubuntu26 20261129.15.1, AMD EPYC 7763 64-Core Processor |
| Pinning | container: `docker run --cpuset-cpus=0,1 --memory=12g --memory-swap=12g --ipc=host` on `node:26-bookworm@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255` (see [ci-environment.md](ci-environment.md)); `availableParallelism` 2, cpuset 0-1, `memory.max` 12884901888 |
| Versions | Node v26.15.0, Playwright 1.63.0, Chromium 153.0.8010.12 |
| Project | the trimmed sample, 45 sheets (`npm run export:sample`) |
| Runs | 6 per row, the first dropped: every figure is the **median of 5** |

Each run removes the project's `assets/` and runs `node --import tsx apps/cli/export.ts <project> --timings`. Wall time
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
| default (1) | 46.3 s | 1849 MB | 2295 MB |
| `--jobs 2` | 39.7 s | 2463 MB | 2295 MB (since container start) |

Wall time per phase, in ms. Type check, server and browser are wall time; render and write add up the sheets'
times across lanes, so with 2 lanes they exceed the wall time. Render is a sheet's import and draw in the page;
write is the screenshot, the atlas and the files.

| Lanes | Type check | Dev server start | Browser launch | Render | Write |
| :--- | ---: | ---: | ---: | ---: | ---: |
| default (1) | 5059 | 867 | 195 | 29451 | 8957 |
| `--jobs 2` | 5067 | 857 | 174 | 51098 | 12029 |

The five kept runs of each row were within 3% of each other (default 45.9 to 46.6 s, `--jobs 2` 39.0 to 40.1 s). The
first run of the default row was slower (49.4 s) and is dropped; the first `--jobs 2` run (40.0 s) was not.

## Viewer memory

The JS heap is read through the Chrome DevTools Protocol after a forced garbage collection (`HeapProfiler.collectGarbage`,
`Performance.getMetrics`, `JSHeapUsedSize`); the RSS is that of the browser's whole process tree. Each figure is the median of
3 fresh Chromium launches, after the list's asset cards have rendered and their images have loaded. The asset list is
virtualized, so the heap barely grows with the list: the cost of 1000 assets shows in the catalog the server sends, not here.

| List | Assets | JS heap | Browser RSS |
| :--- | ---: | ---: | ---: |
| sample | 45 | 25.7 MB | 731 MB |
| synthetic-1000 | 1000 | 26.6 MB | 595 MB |

Rebuild each list:

- `sample`: `npm run example` copies the sample into `projects/soulkeeper` and exports it there.
- `synthetic-1000`: `npx tsx scripts/synthetic-assets.ts --count 1000 --out projects/bench-1000`; the output is byte-identical on every run.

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
(`gh workflow run bench.yml --ref <branch>`), download the `bench-report` artifact and commit it as `baseline.json`.
