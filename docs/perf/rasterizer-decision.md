# Rasterizer decision: warm Chromium or `@napi-rs/canvas` for volume

Which renderer draws a Diorama project's sheets, decided from measurements in the pinned CI container (2 cores, 12 GB,
[ci-environment.md](ci-environment.md)). Diorama makes 2.5D assets only, so there is one direction, `volume`, and one
backend for the whole project. Phase 1 measured it once and recommended warm Chromium for now; Phase 3 measured again after
the type check left the export, and decided.

**Status: decided, 2026-12-14. Volume stays on warm Chromium.** `@napi-rs/canvas` was 0.67x as fast on the whole sample
(the bar is 1.0x), 6% lower in peak memory, and would change the pixels of 14 of the 45 sheets. Nothing switched: the
exports manifest (`tests/gate/exports-manifest.json`) and every committed image are untouched. The scenario of
[targets.json](targets.json) that follows is A. The verdict line is the last line of this file.

## Phase 1 record (FND-08): the volume sheets

Phase 1 ran the same harness (`scripts/spike-rasterizer/`, workflow `Rasterizer spike`) on six sheets, two of them
interface and effect sheets (`ui/`, `vfx/`) that the project's lock does not separate from the rest. The four volume and rig
sheets are what this record keeps. Run https://github.com/leduardo99/diorama/actions/runs/48576292532 (2026-12-10, commit
`54e1e4653e202e5938e49bb4b76a23af131c1455`, draft PR [#121](https://github.com/leduardo99/diorama/pull/121); Node v26.15.0,
Chromium 153.0.8010.12, Playwright 1.63.0, `@napi-rs/canvas` 1.2.1, `piscina` 5.4.0; the pinned container of
[ci-environment.md](ci-environment.md); each set: one warm-up, 3 measured runs, medians).

Chromium's wall then included the exporter's own type check, which no rasterizer does; the verdict used the ratio without it.

| Set | napi wall (ms) | Chromium wall (ms) | Chromium without type check (ms) | Speed | Speed without type check | napi RSS / Chromium RSS (MB) |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| the four volume and rig sheets | 11261 | 10752 | 8219 | 0.95x | 0.73x | 702.5 / 1775.3 |
| `props/tombstone` | 417 | 5078 | 2592 | 12.2x | 6.22x | 162.3 / 1371.6 |
| `scenery/crypt-wall` | 1799 | 6142 | 3636 | 3.41x | 2.02x | 311.2 / 1611.7 |
| `characters/guard/walk` | 5095 | 7319 | 4774 | 1.44x | 0.94x | 414 / 1704.6 |
| `characters/spider/walk` | 5108 | 7155 | 4640 | 1.40x | 0.91x | 347.4 / 1703.7 |

Pixels, napi against Chromium (reduced side-by-side images in [rasterizer-spike/](rasterizer-spike/): Chromium, napi, and the
differing pixels in magenta; the full-size originals were in the CI artifact, which expires on 2027-03-10):

| Sheet | Size | Differing pixels | Max channel delta | Atlas | Side by side |
| :--- | :--- | ---: | ---: | :--- | :--- |
| `props/tombstone` | 128x640 | 0 | 0 | float noise only (1.5e-16) | [props-tombstone.png](rasterizer-spike/props-tombstone.png) |
| `scenery/crypt-wall` | 9216x608 | 0 | 0 | float noise only (1.5e-16) | [scenery-crypt-wall.png](rasterizer-spike/scenery-crypt-wall.png) |
| `characters/guard/walk` | 2592x2592 | 2 | 1 | `meta.data.grips` differs | [characters-guard-walk.png](rasterizer-spike/characters-guard-walk.png) |
| `characters/spider/walk` | 3072x1792 | 249 | 11 | identical | [characters-spider-walk.png](rasterizer-spike/characters-spider-walk.png) |

The person accepted these pixels on 2026-12-10. The spike's shim places each cell's canvas at its pixel position at the
declared scale, with no resampling; a non-integer scale, a background other than `transparent`, JPEG output, `--trim`,
`--scale` and fonts are not covered (the engine uses no `fillText`, `font`, `Path2D` or `filter`).

Two findings carry into Phase 3:

- **The atlas data depends on the JavaScript engine.** The engine's maths runs in Node's V8 under napi and in Chromium's V8
  under the exporter, and the two disagree by one unit in the last place on some floats, and resolve some near-ties of a
  minimum or maximum differently (`meta.data.grips.gripGap.frame`, `.wristLimit.frame`, `.gripDrift.frame` and `.hand`).
  `apps/cli/sheet-hash.ts` hashes the canonical atlas, so a backend switch would move the image gate's atlas hashes even on
  pixel-identical sheets.
- **Batching the path segments is not the lever.** A second run (https://github.com/leduardo99/diorama/actions/runs/48628141948,
  commit `7f82f46`, another CPU model, so only its own numbers compare) recorded `beginPath`, `moveTo`, `lineTo` and curves as
  SVG path data and handed Skia one `Path2D` per fill. It was only about 14% faster on the character sheets, 1.38x against
  Chromium on the four volume sheets (1.01x without the type check), and not pixel-identical to plain napi (Skia's
  `new Path2D(d)` parser is not correctly rounded). Calling the native `lineTo` without the JavaScript wrapper gave no speedup
  either: the cost is Skia processing about 6.6 million segments on the spider sheet, not the N-API boundary. The batching
  code stayed on the draft pull request and in no engine package, and `napi-batched` is not part of the Phase 3 run.

Phase 1 switched nothing (D-25). Its recommendation for 2.5D was warm Chromium, to be re-measured once the segment count was
reduced, the render cache existed and the type check had left the export.

`npx tsx scripts/spike-rasterizer/decide.ts --report <report.json>` (rule `d22`, the default) still prints Phase 1's per-direction
numbers for a report made with `--legacy-directions`.

## Phase 3

Re-measured with the same harness after the type check left the export (REND-03, plan 03-02). The crescent culling of plan 03-04
was dropped (it changed pixels and saved only about 5% of the segments), so the segment count is the engine's as it was. No
production napi backend exists, and none was built before this verdict (D-37).

### Conditions

| | |
| :--- | :--- |
| Date | 2026-12-14 |
| Run | https://github.com/leduardo99/diorama/actions/runs/49349128537 (workflow `Rasterizer spike`, run by hand with `sheets=all` and `rule=d37`, success) |
| Report | [history/phase-03-remeasure.json](history/phase-03-remeasure.json), made at commit `4c5467eb6e3e7301206599feca697c0cf40a45bb` of branch `perf/volume-remeasure` (the side-by-side images were in the CI artifact `spike-report` and are not kept) |
| Runner | `ubuntu-latest`, image ubuntu26 20261129.15.1, Intel Xeon 6973P-C, linux-x64 |
| Pinning | container: `docker run --cpuset-cpus=0,1 --memory=12g --memory-swap=12g --ipc=host` on `node:26-bookworm@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255`; `availableParallelism` 2, cpuset 0-1, `memory.max` 12884901888 |
| Versions | Node v26.15.0, Chromium 153.0.8010.12, Playwright 1.63.0, `@napi-rs/canvas` 1.2.1, `piscina` 5.4.0 |
| Set | every sheet of the trimmed sample (45), the whole-project set: a volume project renders all of its sheets on the volume backend, so the whole set is what a switch changes; `volume-rig` (the 31 sheets that are not `ui/` or `vfx/`) and each sheet are printed beside it for information |
| Method | each set: one unmeasured warm-up render, then 3 measured runs, medians; napi on 2 worker threads, Chromium on the exporter's default lane (1 on 2 cores) and on `--jobs 2` as a second row; `--no-cache`, so every sheet is drawn |
| Type check | the exporter runs none now, so Chromium's "with the type check" column is the export plus `typecheck <project>` timed cold (stamp and build info removed) once per measured run: 5504 ms. `napi-batched` is left out: it is not pixel-identical, so it cannot become a backend |

Only the pinned CI run is evidence (D-03). The runner's CPU model moves wall time by up to 33%, so the numbers are compared
inside this run, and against [targets.json](targets.json) they are indicative.

### The rule (D-37)

napi replaces Chromium for volume only if it is at least 1.0x as fast in both comparisons (the export alone, and the export
plus the type check), uses lower peak RSS, and is deterministic on linux-x64. The type check only adds to Chromium's side, so the
export-alone ratio is always the smaller of the two, and it is the one that decides.

| Condition | napi | Chromium | Result |
| :--- | ---: | ---: | :--- |
| Speed, export alone (needs >= 1.0x) | 48375 ms | 32508 ms | **0.67x, not met** |
| Speed, export plus type check (needs >= 1.0x) | 48375 ms | 38012 ms | 0.79x, not met |
| Peak RSS (needs lower) | 1670.7 MB | 1768.5 MB | lower, met (by 6%) |
| Deterministic across runs and threads, linux-x64 | yes | yes | met |

`decide.ts --rule d37` printed `Volume backend verdict: undecided`, with the binding ratio 0.67x. Against Chromium on
`--jobs 2` (25752 ms, 2126.4 MB) the ratio is 0.53x.

### The numbers

| Set | Sheets | napi (ms) | Chromium, export alone (ms) | Chromium, export plus type check (ms) | Speed, export alone | Speed, with type check | napi / Chromium peak RSS (MB) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| all | 45 | 48375 | 32508 | 38012 | 0.67x | 0.79x | 1670.7 / 1768.5 |
| volume-rig | 31 | 49551 | 30818 | 36322 | 0.62x | 0.73x | 1631.9 / 1678 |
| all, Chromium with --jobs 2 | 45 | 48375 | 25752 | 31256 | 0.53x | 0.65x | 1670.7 / 2126.4 |

napi is faster on the static sheets (props, scenery, gear, icons, `ui/`, `vfx/`: 1.9x to 8.2x each) and
about even or slower on the nine character sheets (0.87x to 1.57x), which take about 43 s of the 68 s that the per-sheet napi
runs add up to. Those decide the whole-project ratio.

Each sheet on its own (a single-sheet run pays the server and browser start, about 2.7 s for Chromium and 0.3 s for napi, so these ratios only rank the sheets):

| Sheet | napi (ms) | Chromium, export alone (ms) | Speed | napi / Chromium peak RSS (MB) |
| :--- | ---: | ---: | ---: | :--- |
| `characters/guard/idle` | 7456 | 6504 | 0.87x | 495.6 / 1492.8 |
| `characters/guard/slash` | 5503 | 5347 | 0.97x | 420.2 / 1424.1 |
| `characters/guard/walk` | 5717 | 5750 | 1.01x | 423.6 / 1456.7 |
| `characters/spider/idle` | 3723 | 4590 | 1.23x | 296 / 1324.9 |
| `characters/spider/spit` | 4895 | 5178 | 1.06x | 325 / 1365.4 |
| `characters/spider/walk` | 5846 | 5331 | 0.91x | 347.2 / 1440 |
| `characters/wolf/bite` | 2646 | 4161 | 1.57x | 244.6 / 1206.8 |
| `characters/wolf/idle` | 3971 | 4809 | 1.21x | 317.3 / 1325.3 |
| `characters/wolf/walk` | 3049 | 4166 | 1.37x | 289.9 / 1219.9 |
| `gear/bone-skull` | 440 | 3036 | 6.90x | 160.7 / 1031.7 |
| `gear/helm-crest` | 481 | 3057 | 6.36x | 160.3 / 1065.2 |
| `icons/round-shield` | 434 | 3008 | 6.93x | 160.3 / 1051 |
| `props/reliquary` | 544 | 2945 | 5.41x | 167.9 / 1091.1 |
| `props/tombstone` | 533 | 3050 | 5.72x | 175.6 / 1085.7 |
| `scenery/bone-pile` | 722 | 3020 | 4.18x | 161.5 / 1066 |
| `scenery/candle-cluster--flicker` | 624 | 2976 | 4.77x | 161 / 1050.5 |
| `scenery/crypt-door` | 495 | 2941 | 5.94x | 167.1 / 1071.1 |
| `scenery/crypt-wall` | 2313 | 4368 | 1.89x | 310.3 / 1321.9 |
| `scenery/dead-tree` | 492 | 2957 | 6.01x | 157 / 1034.5 |
| `scenery/grave-dirt` | 1848 | 4071 | 2.20x | 267.4 / 1139.4 |
| `scenery/iron-fence` | 1949 | 3736 | 1.92x | 247.8 / 1351.7 |
| `scenery/lantern-post` | 434 | 2883 | 6.64x | 158.3 / 1058.2 |
| `scenery/lever--pull` | 961 | 3272 | 3.40x | 196.3 / 1097.4 |
| `scenery/reliquary--open` | 604 | 3005 | 4.98x | 176.3 / 1049.9 |
| `scenery/ruined-wall` | 1566 | 3682 | 2.35x | 274.1 / 1178.2 |
| `scenery/soul-brazier--burn` | 866 | 3154 | 3.64x | 190.8 / 1085.4 |
| `scenery/soul-puddle--shimmer` | 412 | 2866 | 6.96x | 140.4 / 1024.8 |
| `scenery/soul-puddle` | 353 | 2825 | 8.00x | 146.3 / 1053.6 |
| `scenery/urn` | 455 | 2892 | 6.36x | 165.4 / 1057.4 |
| `scenery/wood-fence` | 685 | 3236 | 4.72x | 189.9 / 1106.4 |
| `scenes/crypt-entrance` | 1369 | 3690 | 2.70x | 208 / 1152.6 |
| `ui/ability-slot` | 430 | 2920 | 6.79x | 144.7 / 1021.6 |
| `ui/button` | 336 | 2757 | 8.21x | 132.6 / 1022 |
| `ui/cursor` | 432 | 2879 | 6.66x | 144.1 / 1062.8 |
| `ui/damage-font` | 661 | 3193 | 4.83x | 167.2 / 1054 |
| `ui/dialog-panel` | 477 | 3027 | 6.35x | 167 / 1045.5 |
| `ui/health-bar` | 368 | 3009 | 8.18x | 141.8 / 997.4 |
| `ui/inventory-slot` | 368 | 2956 | 8.03x | 143.2 / 1026.6 |
| `ui/portrait-frame` | 439 | 3138 | 7.15x | 142.5 / 1036.4 |
| `ui/tooltip` | 373 | 3066 | 8.22x | 140.5 / 999.8 |
| `vfx/cast-circle` | 444 | 3156 | 7.11x | 142.8 / 1024.7 |
| `vfx/dust-puff` | 388 | 3106 | 8.01x | 141.9 / 1003.2 |
| `vfx/soul-bolt` | 621 | 3400 | 5.48x | 174.3 / 1106.5 |
| `vfx/soul-burst` | 407 | 3075 | 7.56x | 140.3 / 1023.1 |
| `vfx/soul-shockwave` | 518 | 3221 | 6.22x | 155 / 1046.8 |

### Pixels

31 of the 45 sheets are pixel-identical to Chromium's, and no sheet differs in size. The 14 that differ are listed for
information, since nothing switches (the Phase 1 acceptance of 2026-12-10 covered six sheets, and a switch would change every
sheet below):

| Sheet | Size | Differing pixels | Share of drawn pixels | Max channel delta | Atlas |
| :--- | :--- | ---: | ---: | ---: | :--- |
| `characters/guard/slash` | 2592x2592 | 71 | 0.011% | 99 | differs |
| `characters/guard/walk` | 2592x2592 | 2 | 0.00033% | 1 | differs |
| `characters/spider/idle` | 2048x1792 | 93 | 0.017% | 8 | identical |
| `characters/spider/spit` | 2560x1792 | 138 | 0.019% | 11 | identical |
| `characters/spider/walk` | 3072x1792 | 249 | 0.030% | 11 | identical |
| `characters/wolf/bite` | 2240x1536 | 43 | 0.0094% | 55 | identical |
| `scenery/crypt-door` | 224x1184 | 130 | 0.35% | 100 | float noise only |
| `scenery/lever--pull` | 1024x640 | 2869 | 1.3% | 255 | float noise only |
| `scenery/reliquary--open` | 160x1536 | 279 | 0.37% | 2 | float noise only |
| `scenery/soul-brazier--burn` | 1280x312 | 2076 | 1.5% | 255 | float noise only |
| `scenes/crypt-entrance` | 1248x984 | 6545 | 1.0% | 5 | float noise only |
| `vfx/cast-circle` | 2240x268 | 3437 | 2.0% | 255 | identical |
| `vfx/soul-bolt` | 1056x3136 | 45187 | 6.3% | 255 | identical |
| `vfx/soul-burst` | 1512x232 | 3921 | 5.2% | 255 | identical |

`meta.lockHash` is written by the exporter and not by the spike's napi renderer, so `compare.ts` leaves that key out; the other
atlas differences are the engine-dependent floats and the grips near-ties of Phase 1.

### The choice

The maintainer chose **stay** on 2026-12-14, on the numbers above (napi 48.4 s and 1671 MB against Chromium 32.5 s and 1769 MB,
0.67x where 1.0x was needed, and 14 sheets that would change pixels). `simplify` was the alternative: a declared geometry
simplification and a second re-measure. It was not chosen. Fewer segments would speed up both backends (the Phase 1 addendum
found the cost in Skia's segment processing, and a smaller scene lowers Chromium's time as well), while napi would have to cut
about a third of its time just to tie. That is an inference from the Phase 1 lead, not a measurement.

Scenario A of [targets.json](targets.json) applies: wall time at most 40 s (Chromium's export alone was 32.5 s here) and peak RSS
at most 1700 MB (1769 MB here, 4% above, on a different runner CPU from the baseline's, so the end-of-phase run of plan 03-14
judges it). Plan 03-12 runs; plans 03-01, 03-06, 03-07 and 03-11 (the napi backend and its parity work) do not.

Volume backend verdict: stay
