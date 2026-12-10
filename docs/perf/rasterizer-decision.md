# Rasterizer decision: warm Chromium or `@napi-rs/canvas`, per direction

What Phase 3 (REND-05) should render with, painted and 2.5D, decided from one spike in the pinned CI container and the
person's look at the pixels. **Phase 1 switches nothing (D-25):** this document recommends, the exports manifest
(`tests/gate/exports-manifest.json`) and every committed image are untouched, and the switch in Phase 3 is a declared
rebaseline.

**Status: decided.** The automatic D-22 conditions are evaluated below, the person reviewed the pixels on 2026-12-10
(painted: accept, 2.5D: accept), and the recommendation per direction is at the end: **painted: `@napi-rs/canvas`;
2.5D: warm Chromium for now.**

## How it was measured

| | |
| :--- | :--- |
| Date | 2026-12-10 |
| Run | https://github.com/leduardo99/diorama/actions/runs/48576292532 (workflow `Rasterizer spike`, run by hand, success) |
| Artifact | `spike-report` (`report.json` and `side-by-side/<sheet>.png`), expires 2027-03-10 (the full-size originals live there); reduced copies of the images are in [rasterizer-spike/](rasterizer-spike/) |
| Commit | `54e1e4653e202e5938e49bb4b76a23af131c1455` (head of the draft PR [#121](https://github.com/leduardo99/diorama/pull/121), branch `perf/rasterizer-spike`) |
| Runner | `ubuntu-latest`, image ubuntu26 20261207.23.1, Intel Xeon 6975P-C, linux-x64 |
| Pinning | container: `docker run --cpuset-cpus=0,1 --memory=12g --memory-swap=12g --ipc=host` on `node:26-bookworm@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255` (see [ci-environment.md](ci-environment.md)); `availableParallelism` 2, cpuset 0-1, `memory.max` 12884901888 |
| Versions | Node v26.15.0, Chromium 153.0.8010.12, Playwright 1.63.0, `@napi-rs/canvas` 1.2.1, `piscina` 5.4.0 |
| Method | each set: one unmeasured warm-up render, then 3 measured runs, medians; napi on 2 worker threads, Chromium on the exporter's default lanes (1 here) |

Only the pinned CI run is evidence (D-03). Numbers from a laptop only proved the harness runs.

## What was compared, and why these sheets

Six real sheets of the trimmed sample, chosen to cover both directions and the costs that differ most (D-24, D-25):

| Direction | Sheet | Why |
| :--- | :--- | :--- |
| painted | `ui/dialog-panel` | flat shapes, a nine-slice interface piece: the cheapest case |
| painted | `vfx/soul-burst` | glows, soft edges and small glints: where anti-aliasing shows |
| 2.5D | `props/tombstone` | a volume prop in 8 facings |
| 2.5D | `scenery/crypt-wall` | a wide scenery sheet of volumes |
| 2.5D | `characters/guard/walk` | a rigged humanoid: many frames, many path segments |
| 2.5D | `characters/spider/walk` | a rigged creature: the heaviest sheet |

Painted is the sheets of `ui/` and `vfx/`; 2.5D is every other sheet (`scripts/spike-rasterizer/decide.ts`).

The spike code is isolated under `scripts/spike-rasterizer/` with its own dependencies and lockfile, installed with
`--ignore-scripts`: the root `package.json`, `package-lock.json` and the manifest are unchanged. Two packages were
approved by the person before install (`@napi-rs/canvas` 1.2.1, `piscina` 5.4.0). **A third was not named in that
approval and is disclosed here:** `piscina` declares an optional dependency on `@napi-rs/nice` 1.1.1, a native package
by the same maintainers as `@napi-rs/canvas` (repository github.com/Brooooooklyn/nice, no install script), with
per-platform binaries as optional dependencies (`@napi-rs/nice-linux-x64-gnu` 1.1.1 is the one CI loads). Their lockfile
integrities equal the registry's. If Phase 3 picks napi, the packages that ship (and whether `piscina`, with `nice`, is
needed at all) are decided and approved again there.

## Measurements

Per set. Chromium's wall time includes what the exporter always does and no rasterizer does: the type check of the
project, the Vite server and the browser start. The verdict uses the stricter ratio, the one **without** the type check
(the server and browser start stay in); both are shown. Peak RSS counts a page shared by two processes twice, so a
Chromium tree reads high; read memory as a direction, not an exact figure (`cgroupPeakMb` is unavailable in the
container).

| Set | Sheets | napi wall (ms) | Chromium wall (ms) | Chromium without type check (ms) | Speed | Speed without type check | napi RSS / Chromium RSS (MB) | Deterministic (napi / Chromium) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| painted | 2 | 388 | 5122 | 2639 | 13.2x | 6.80x | 168.9 / 1356.6 | yes / yes |
| 2.5D | 4 | 11261 | 10752 | 8219 | 0.95x | 0.73x | 702.5 / 1775.3 | yes / yes |
| `ui/dialog-panel` | 1 | 357 | 4997 | 2490 | 14.0x | 6.97x | 163.2 / 1361.4 | yes / yes |
| `vfx/soul-burst` | 1 | 295 | 4937 | 2447 | 16.7x | 8.29x | 133.7 / 1339.2 | yes / yes |
| `props/tombstone` | 1 | 417 | 5078 | 2592 | 12.2x | 6.22x | 162.3 / 1371.6 | yes / yes |
| `scenery/crypt-wall` | 1 | 1799 | 6142 | 3636 | 3.41x | 2.02x | 311.2 / 1611.7 | yes / yes |
| `characters/guard/walk` | 1 | 5095 | 7319 | 4774 | 1.44x | 0.94x | 414 / 1704.6 | yes / yes |
| `characters/spider/walk` | 1 | 5108 | 7155 | 4640 | 1.40x | 0.91x | 347.4 / 1703.7 | yes / yes |

The whole list (six sheets): napi 12027 ms and 666 MB; Chromium 11072 ms and 1906 MB with one lane, 9468 ms and 2346 MB
with `--jobs 2`. The ratio is 0.92x, so napi is not faster across the whole list either.

## Pixels, napi against Chromium

Identical on three different CPU models. In every image Chromium is the first panel, napi the second and the differing
pixels in magenta over a dim copy the third (side by side for `ui/dialog-panel`, `props/tombstone` and
`characters/guard/walk`, stacked top to bottom for the sheets wider than tall).

The three small images are the CI artifact's, unaltered. The three large ones (`scenery/crypt-wall`,
`characters/guard/walk`, `characters/spider/walk`) would add 7.3 MB to the repository, so the copies here are reduced: the
three panels shrunk to a quarter of their size (an overview, where a single differing pixel no longer shows), and, for the
two character sheets, close-ups at 6x to 8x of the places where the pixels differ (the 2 pixels of the guard; the three
largest clusters of the spider's 249 pixels): Chromium, napi and the differences, row by row, under the overview. The
full-size originals are in the CI artifact above until 2027-03-10.

| Sheet | Direction | Size | Differing pixels | Share of the sheet | Share of drawn pixels | Max channel delta | Atlas | Side by side |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | :--- | :--- |
| `ui/dialog-panel` | painted | 192x144 | 0 | 0 | 0 | 0 | identical | [ui-dialog-panel.png](rasterizer-spike/ui-dialog-panel.png) |
| `vfx/soul-burst` | painted | 1512x232 | 3921 | 1.1% | 5.2% | 255 | identical | [vfx-soul-burst.png](rasterizer-spike/vfx-soul-burst.png) |
| `props/tombstone` | 2.5D | 128x640 | 0 | 0 | 0 | 0 | float noise only (1.5e-16) | [props-tombstone.png](rasterizer-spike/props-tombstone.png) |
| `scenery/crypt-wall` | 2.5D | 9216x608 | 0 | 0 | 0 | 0 | float noise only (1.5e-16) | [scenery-crypt-wall.png](rasterizer-spike/scenery-crypt-wall.png) |
| `characters/guard/walk` | 2.5D | 2592x2592 | 2 | 0.000030% | 0.00033% | 1 | `meta.data.grips` differs | [characters-guard-walk.png](rasterizer-spike/characters-guard-walk.png) |
| `characters/spider/walk` | 2.5D | 3072x1792 | 249 | 0.0045% | 0.030% | 11 | identical | [characters-spider-walk.png](rasterizer-spike/characters-spider-walk.png) |

- `vfx/soul-burst`: 1455 of the 3921 differing pixels differ by at most 2, 2038 by at most 8, 1324 by more than 32. They
  sit on the small glints and diamonds of the burst, which napi anti-aliases slightly differently; the large glows match.
- `characters/spider/walk`: of 249 differing pixels, 176 differ by at most 2 and 242 by at most 8; none by more than 32.
- `characters/guard/walk`: 2 pixels, each by 1.
- Three sheets are pixel-identical (`ui/dialog-panel`, `props/tombstone`, `scenery/crypt-wall`).

These are observations. Whether the differences are acceptable is the person's call (D-23), below.

## The atlas data depends on the JavaScript engine too

The engine's maths runs in Node's V8 under napi and in Chromium's V8 under the exporter, and the two disagree by one unit
in the last place on some floats: the atlases of `tombstone` and `crypt-wall` differ at a relative 1.5e-16 in a `y` value,
and `characters/guard/walk` resolves some near-ties of a minimum or maximum differently (`meta.data.grips.gripGap.frame`,
`.wristLimit.frame`, `.gripDrift.frame` and `.gripDrift.hand`). `apps/cli/sheet-hash.ts` hashes the canonical atlas, so any
backend switch moves the image gate's atlas hashes even on pixel-identical sheets: Phase 3 declares that rebaseline, or
rounds the atlas numbers in the writer.

## D-22 evaluated per direction

Printed by `npx tsx scripts/spike-rasterizer/decide.ts --report <spike-report>/report.json` on the artifact above. D-22:
napi replaces Chromium for a direction only if it is at least 1.5x faster in wall time **and** lower in peak RSS on the
pinned 2-core container **and** deterministic across runs and workers on linux-x64. The speed test passes only if it holds
both with and without the exporter's type check.

| Direction | Speed (>= 1.5x) | Memory | Deterministic | Automatic conditions |
| :--- | :--- | :--- | :--- | :--- |
| painted | 13.2x, 6.80x without the type check | lower (169 against 1357 MB) | yes | **met** |
| 2.5D | 0.95x, 0.73x without the type check | lower (703 against 1775 MB) | yes | **not met** (speed) |

Inside 2.5D, napi is faster on the static volume sheets (`tombstone` 12.2x, `crypt-wall` 3.41x, and still 2.02x without the
type check) and slower on the two character sheets (1.44x and 1.40x with the type check, 0.94x and 0.91x without it). The
character sheets are most of the set's time. A local profile on a Mac (a lead, not evidence) first put napi's time in the N-API boundary: the spider sheet issues about
6.6 million `lineTo` calls. The batching experiment in the addendum below tested that, and it was not the boundary. D-24
decides per direction, so none of this changes the verdict above.

## What the spike did not cover

- The shim places each cell's canvas at its pixel position at the declared scale, with no resampling. All six sheets are
  single-canvas cells at scale 2. A non-integer scale, a background other than `transparent`, JPEG output, `--trim`,
  `--scale` or fonts are not covered (the engine uses no `fillText`, `font`, `Path2D` or `filter`, and the spike sheets
  use none).
- Alpha post-processing (`snapAlpha`, `bayerDitherAlpha`) is ported line for line.
- Six sheets of one project, on one runner type. Across three runner CPU models the differing-pixel counts were the same;
  the wall times were not (the lane count that is best for Chromium moves with the runner).

## Pixel review (D-23)

The person looked at the side-by-side images by eye (D-23: no numeric threshold) and answered in chat on 2026-12-10,
quoted exactly: **"Pintado e 2.5D aceitos"**, that is, `painted: accept`, `2.5D: accept`, with no note. That covers the
glints of `vfx/soul-burst` (3921 pixels, up to 255 in one channel) and the 249 pixels of `characters/spider/walk` (up to
11), and the one-level pixels of `characters/guard/walk`.

## Addendum: batching path segments (a second CI run)

The person asked to try batching the character sheets' path segments, since the first run's suspect was the N-API call
count. Run https://github.com/leduardo99/diorama/actions/runs/48628141948 (workflow `Rasterizer spike`, commit `7f82f46` of
the draft PR [#121](https://github.com/leduardo99/diorama/pull/121); same pinned container and versions, on an Intel Xeon
Platinum 8573C, a different CPU model from the official run, so **only the numbers inside this run compare**; the official
evidence above stays run 48576292532). The spike's `napi-batched` backend (`scripts/spike-rasterizer/batch-context.ts`,
spike only, never an engine package) records `beginPath`, `moveTo`, `lineTo`, curves and `rect` as SVG path data and hands
the native context one `Path2D` per fill, stroke or clip.

| Set, in this run | napi (ms) | napi-batched (ms) | Chromium (ms) | Chromium without type check (ms) | batched speed against Chromium | without type check | RSS napi-batched / Chromium (MB) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `characters/guard/walk` | 6795 | 5920 | 11455 | 6968 | 1.94x | 1.18x | 542 / 1767 |
| `characters/spider/walk` | 6524 | 5585 | 10649 | 6390 | 1.91x | 1.14x | 542 / 1748 |
| 2.5D (four sheets) | 17173 | 12318 | 16959 | 12434 | 1.38x | 1.01x | 989 / 1972 |
| whole list | 17996 | 12436 | 17328 | 12738 | 1.39x | 1.02x | 994 / 1980 |

- **Not pixel-identical to plain napi.** Against Chromium, batched differs in 24 pixels of `guard/walk` (max delta 4;
  plain napi 2) and 304 of `spider/walk` (max delta 11; plain napi 249); against plain napi it differs in 22 pixels of the
  guard (max delta 4) and 55 of the spider (max delta 3). The other four sheets are unchanged. The cause is Skia's
  `new Path2D(d)` number parser, which is not correctly rounded, so a batched path is not the same path as one built by
  segment calls.
- **Only about 14% faster on the character sheets** (guard 13%, spider 14%), and about 1.4x against Chromium in the 2.5D
  group, 1.01x without the type check. **Still not 1.5x**, so the 2.5D automatic conditions stay unmet.
- **Memory is higher** than plain napi (989 against 668 MB in the 2.5D set) and still about half of Chromium's.
- **The real finding:** calling the native `lineTo` without the JavaScript wrapper gave no speedup either. The cost is Skia
  processing about 6.6 million segments on the spider sheet, not the N-API boundary. Batching moves the cost around by
  about 14% and costs exactness; it is not the lever.

**Phase 3 lead:** reduce the number of segments the engine emits (curve flattening, and texture detail finer than a pixel
shows). That is a declared image change through the image gate, and it lowers Chromium's time as well, so it is worth doing
whichever backend wins.

## Recommendation for Phase 3 (D-22 plus the pixel review, per direction, D-24)

napi replaces Chromium for a direction only where every D-22 condition was met and the person accepted the pixels.

| Direction | D-22 automatic conditions | Pixels (person) | Recommendation |
| :--- | :--- | :--- | :--- |
| painted | met (13.2x, 6.80x without the type check; memory lower; deterministic) | accepted | **`@napi-rs/canvas`** |
| 2.5D | not met (0.95x, 0.73x without the type check; batching reaches 1.38x and 1.01x) | accepted | **warm Chromium for now** |

- **painted: napi.** Every condition holds with a wide margin and the person accepted the glint differences of
  `vfx/soul-burst`. Adopting it is a declared image change for that sheet (3921 pixels) and a declared atlas-hash
  rebaseline (above), approved in Phase 3 together with the packages that ship (`@napi-rs/canvas`, and whether `piscina` and
  its optional `@napi-rs/nice` are needed at all).
- **2.5D: warm Chromium.** The pixels are accepted, so this is a speed decision: napi is slower than Chromium on the
  heaviest sheets, with or without batching. **Re-measure in Phase 3** against D-22 after three things change what is being
  compared: the engine's segment count is reduced (the lead above), the cache (REND-02) so unchanged sheets are not
  rendered at all, and the type check leaves the export (REND-03). Until that measurement meets D-22, 2.5D stays on Chromium.
- The two directions may use different backends (D-24).

## Phase 3

Phase 3 switches a backend only on this decision, as a declared rebaseline of the image gate (the manifest diff is the
declaration, AGENTS.md "The image gate"). **Nothing switches in Phase 1 (D-25):** the exports manifest and every committed
image are untouched. The batching code stays on the spike's draft pull request and in no engine package.
