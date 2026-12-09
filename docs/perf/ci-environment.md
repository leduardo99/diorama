# CI environment: what a hosted runner gives a 2-core, 12 GB target

Measured on 2026-12-09 by the `CI probe` workflow (`.github/workflows/probe.yml`), run URL
https://github.com/leduardo99/diorama/actions/runs/48406327466, on `ubuntu-latest`, which resolved to the runner image `ubuntu-26.04` version 20261129.15.1 (x64, Linux). Each pinning mode
ran `node scripts/ci-probe.ts <mode>`, which prints the facts below as JSON. These are the numbers as the probe
printed them.

## Pinning modes

| Mode | nproc | availableParallelism | cpusetEffective | memoryMax | memoryPeakAvailable | CPU model |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| host (no pinning) | 4 | 4 | 0-3 | max | true | AMD EPYC 9V45 96-Core Processor |
| container | 2 | 2 | 0-1 | 12884901888 | true | AMD EPYC 9V45 96-Core Processor |
| systemd | 2 | 2 | 0-1 | 12884901888 | true | AMD EPYC 9V45 96-Core Processor |

- `container` is `docker run --rm --cpuset-cpus=0,1 --memory=12g --memory-swap=12g --ipc=host` on the image
  `node:26-bookworm`, Node v26.15.0. Image digest: `sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255`.
- `systemd` is `sudo systemd-run --scope -p AllowedCPUs=0-1 -p MemoryMax=12G taskset -c 0,1 node ...`, Node v26.13.1
  (the setup-node build on the host). The probe read its own cgroup, `run-p2422-i8758.scope`.
- `host` ran Node v26.13.1 in the runner service's cgroup.
- `os.cpus().length` was 4 in all three modes: it does not follow the pinning, `os.availableParallelism()` and `nproc` do.
- `memory.peak` exists in all three cgroups.

## Exports across runners

`npm run export:sample` ran on two independent runners and every file of the sample's assets folder was hashed
(sha256, sorted by path, 396 files on each).

| Runner | CPU model |
| :--- | :--- |
| a | AMD EPYC 9V45 96-Core Processor |
| b | AMD EPYC 9V74 80-Core Processor |

Result, from the `compare` job: **EXPORTS IDENTICAL ACROSS RUNNERS**.

Both runners used Node v26.13.1, Playwright 1.63.0 and Chrome for Testing 153.0.8010.12 (Playwright chromium v1243, as installed by
`npx playwright install --with-deps chromium`).

A second run of the same workflow on the next commit (https://github.com/leduardo99/diorama/actions/runs/48408872736) compared runner a,
AMD EPYC 9V45 96-Core Processor, with runner b, AMD EPYC 7763 64-Core Processor: 396 files on each, also **EXPORTS IDENTICAL ACROSS RUNNERS**.
The first attempt of runner a stalled in the Chromium install step for more than nine minutes (the same step took 38 seconds
on runner b); the job was cancelled and re-run, and the re-run finished. A hung install step is the only failure seen.

## Pinning method

The method for the baseline (plan 01-07) and the spike (plan 01-12) is **container**: the first mode in the table
whose `availableParallelism` is 2 and whose `memoryMax` is 12 GiB (12884901888). The `systemd` mode also reached both
values and is the fallback. The container is pinned by digest, as recorded above, so later workflows name the image by
`node@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255` rather than by tag.
