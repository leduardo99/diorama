# Phase 2: Pixel Art End to End - Research

**Researched:** 2026-12-10
**Domain:** Deterministic pixel-art asset pipeline (typed-array indexed buffer, indexed PNG, content-addressed render cache, style lock, cited rules KB, exact checks, pixel characters on a 3D skeleton rig), inside an npm-workspace TypeScript monorepo
**Confidence:** MEDIUM-HIGH (code facts HIGH, read this session; algorithm thresholds and two licence questions MEDIUM/LOW and flagged)

> Planned against the **end state of Phase 1** (workspace packages, `@diorama/schema`, image gate, guard). In this worktree, Phase 1 plans 01-10, 01-11, 01-12, 01-16 and 01-17 have shipped (SUMMARY files exist); **01-13 (sandboxed workspace, ids not paths) and 01-14 (rasterizer decision) have not** (PLAN only). Anything below that depends on `projectId` / `assetId` / `createWorkspace` is written against the 01-13 PLAN, not against code. [VERIFIED: ls .planning/phases/01-safety-nets-and-measured-baseline, 01-13-PLAN.md objective]

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

Carried forward from Phase 1 (not re-asked):
- Phase 2 changes no existing image. New pixel fixture sheets are added to the gate by committing the corrected manifest (D-09 of Phase 1); an atlas-only change follows D-30 below.
- Strict schemas with `{ code, path, hint }` (Phase 1 D-19) cover the style lock, rule files, findings and the input and output of every new command. Reuse `@diorama/schema` (`validate`, `parseJson`, the issue codes) from plan 01-10; do not add a second validator.
- `RenderBackend` is chosen per direction (Phase 1 D-24). Today the interface exists only inside the spike harness `scripts/spike-rasterizer/`; Phase 2 creates the real one in the render pipeline. There must be one `RenderBackend` after Phase 2 (ARCH-08 spirit: no module twice); the spike harness may import it or stay as a frozen spike.
- The pixel package is created in this phase (Phase 1 D-13). Packages are private and export `.ts` source (Phase 1 D-16). Node 26 only.
- Determinism: `createRng` with a seed, no clock, no `Math.random` (Phase 1 D-18). Pixel decisions (outline, threshold, dither, palette snap) happen in integer or typed-array space.
- New commands are small modules with schema-validated input and output so Phase 4 registers them as operations without a rewrite (ROADMAP cross-phase note).

Style lock:
- **D-01:** The source of truth for a project's style is a JSON file, `style.lock.json`, at the project root, validated by a strict schema in `@diorama/schema`. JSON over YAML: the Phase 1 schemas already read JSON, its hash uses the same canonical JSON as the manifest (Phase 1 D-10), and no YAML parser dependency is added. Comments are not needed: every override carries a `reason` field. The project's `theme.ts` no longer defines colors; it reads typed tokens from the lock (a command generates the typed accessor file, or the tokens are imported with types; the planner chooses). Name things `style lock` / `style-lock` in code: `apps/cli/lock.ts` already means the process lock of `npm run example`. — **Reversibility:** costly — every project's theme, the presets, the generated token file and the docs move together; going back means regenerating TS themes for every project.
- **D-02:** The lock holds: direction (`pixel` | `painted` | `volume`), palette with named tokens grouped into ramps, pixel size and export scale hint, outline rule, light (8-way direction or vector), camera, scale (character height), highlight tokens (D-27), facings default (D-17), recorded overrides (D-05), a `version`, and the source and licence of a public palette when one is used.
- **D-03:** LOCK-02 means "origin in tokens": every color an asset draws starts from a lock token. Deriving from a token (`lerpColor`, `alpha()`, light shading in painted and volume) stays allowed. In pixel mode every final pixel must also be a palette member (PIX-02, PX-01). The sample and the fixtures migrate from their theme tokens to a lock with zero image change.
- **D-04:** Pixel presets combine two axes: a few neutral size presets defined by measure, never by genre (character about 16, 32 or 48 px tall, 16 or 32 colors, default outline and light), and a palette choice: a built-in ramped palette, a licence-checked public palette (for example from Lospec, such as PICO-8, DawnBringer 32 or Endesga 32, each stored with author, URL and licence, refused if the licence is NC, ND or unknown), or the user's own palette. No built-in "Diorama look".
- **D-05:** A user's own palette is imported from `.hex`, `.gpl` (GIMP/Lospec) or a PNG of swatches. The import proposes ramps (group by hue, order by OKLab lightness), writes them into the lock and reports what does not close: a non-monotonic ramp (CL-02) or near-duplicate colors (CL-04). The user or the agent confirms or edits; nothing is invented silently.
- **D-06:** An asset can leave the lock only through a per-asset override recorded in the lock: asset id or glob, the field, the value, and a mandatory `reason`. Checks accept a declared deviation and list it in their report; an undeclared deviation fails.
- **D-07:** Assets reference tokens by stable names (for example `skin.2`). Changing a token's value recolors every asset that uses it and re-renders exactly those sheets (LOCK-03). Removing or renaming a token still in use fails `check` with the places that use it. The lock has a `version` and a migrate command; there is no automatic re-snap to the nearest color.

How the agent draws pixel art:
- **D-08:** Pixel sheets export at native 1x (one logical pixel is one image pixel). The atlas declares `filter: nearest`, a suggested integer display scale and padding; runtime and Phaser scale by integers. An optional integer `--scale N` at export serves engines that want pre-scaled art. PX-04 checks that no fractional or mixed pixel size appears.
- **D-09:** Three authoring paths draw into the same indexed buffer, all with no browser: (1) integer primitives (pixel, Bresenham line, rectangle, ellipse, flood fill, mirror); (2) ASCII matrices with a token legend (as NoctAssetForge's `PixelCanvas` does); (3) vector silhouettes (paths, shapes) rasterized by a pure-TS scanline with a threshold and no antialiasing. Generation forbids gradients, allows only integer transforms and pivots, and snaps every color to the palette (PIX-02).
- **D-10:** The outline is a deterministic finishing pass driven by the lock's outline rule: none, single color, or selective (lighter on the lit side, darker in shadow, OL-02). The pass produces 1 px lines with no doubles (PX-06). An asset may switch the pass off and draw its outline by hand, recorded as an override (D-06).
- **D-11:** Shading helpers read the lock's light and pick a ramp step per face or region from its approximate normal against the light, never from distance to the edge (the pillow-shading cause). The agent can still shade by hand with ramp tokens. The pillow-shading detector (PX-09, A2) is Phase 3.
- **D-12:** Tiles: a tileset declares a template, blob 47 or Wang 16 edges. The engine builds the sheet and writes the mask-to-tile map in the atlas. The blob 47 set is composed from a few drawn quadrants so the agent does not draw 47 tiles. TL-01 (wrap), TL-03 (coverage) and TL-04 (shared edges) check it.
- **D-13:** Dithering exists only as a named, bounded op: ordered Bayer or a pattern, between two adjacent tokens of one ramp, inside a declared region. No random noise as detail. Overuse detection (PX-11, A2) is Phase 3.
- **D-14:** Props and effects animate frame by frame with the existing clock and clip model (`t = frame / frames`, states, clips, events), integer transforms only. Animation must be verified, not assumed. Exact checks (A1): a loop closes exactly (its last frame leads into frame 0 with no jump), a transition's first and last frames equal its still states pixel for pixel, every frame passes the palette and alpha checks, and no frame shows a 1 px jitter its pivot does not explain. Judgment review images (J): a 1x filmstrip and an onion skin.

Pixel characters on the rig (PIX-04):
- **D-15:** The generic rig computes the pose as it does today. Each part (head, torso, arm, leg, item) has sprites drawn for a few bone angles. The engine picks the sprite of the nearest drawn angle and only translates it to the joint, rounded to an integer. Pixels are never rotated (no RotSprite, no render-then-pixelate). The outline pass runs after compositing. — **Reversibility:** costly — templates, gear parts and checks are all drawn per angle; a rotation-based approach would redo them.
- **D-16:** Each part declares its angle step: 45° by default, 22.5° for long weapons where a wrong angle shows. The templates come covered. A check warns when a clip needs an angle too far from the nearest drawn one.
- **D-17:** Facings are configurable: 4 by default (S, N, E, W, with W mirroring E when the asset allows), 8 optional. The default lives in the lock; an asset may override.
- **D-18:** The pixel direction ships neutral mannequin part templates for each size preset (16, 32, 48 px) and each facing, all in tokens. The agent starts from them: swaps tokens, edits by ASCII or primitives, adds clothes and items on sockets.
- **D-19:** Clips reuse the generic rig clips (idle, walk, attack, hit, death and the rest) with a pixel sampling: few frames (a walk in 4 to 8), per-frame durations, held key poses, instead of interpolating at a high frame rate. This avoids 1 px jitter between frames.
- **D-20:** Gear and outfits keep the existing data model (`defineGearAsset`, catalogs, slots, sockets per frame). A pixel piece provides per-angle sprites for the part it covers; layer order comes from the rig. No parallel gear system.

Rules and checks:
- **D-21:** The knowledge base gets only what Phase 2 uses: about 25 to 35 rules covering pixel (PX), color ramps (CL), outlines (OL), tiles (TL), pixel animation, and the judgment (J) rules behind the review images. Each rule is restated in Diorama's own words with a primary source actually read (author, URL, access date, source licence). Rule-content pull requests list their sources, and the maintainer approves them before merge. Full coverage (painted, 2.5D, UI) is Phase 3 (RULE-02).
- **D-22:** When a pixel sheet fails an exact (A1) check, export still writes the sheet, so the error can be seen, and prints the findings. `npm run check` and CI fail while an A1 finding is open or an override has no reason.
- **D-23:** `rules search` returns at most 5 short rules, filtered by the project's direction and style lock (size, outline, palette). Each result carries its id, one-sentence statement, tier (A1, A2 or J), the check that enforces it and its citation. `rules show <id>` prints the full "why". Output in text and `--json` (Phase 4 reuses the JSON for MCP). The search index (MiniSearch) is prebuilt as one static artifact.
- **D-24:** Findings share one schema (CHK-01): rule id, sheet, cell or frame, x/y, measured value, threshold, tier, fix hint. The CLI uses it now; the viewer (Phase 5) and MCP (Phase 4) consume it later.
- **D-25:** Fixtures: in `tests/fixtures/`, each A1 check gets good fixtures (outlined sprite, tile, ramp, autotile set, a 4-facing character with one clip) that must pass, and labelled bad fixtures, one per rule, that must fail exactly on that rule. All are exported and gated in CI. This is the pixel direction's `ArtDirection` conformance suite. No new sample project.
- **D-26:** Judgment rules return review images instead of pass/fail: gray, silhouette, flipped, 1x and side by side, plus the animation filmstrip and onion skin (D-14).
- **D-27:** Orphan pixels (PX-05): the lock marks some tokens as highlight tokens (an eye glint, a spark). A single isolated pixel passes only in a highlight token; anywhere else it fails with its position. No heuristic.

Viewer:
- **D-28:** The viewer changes only in three ways. New project gains a direction picker (pixel, painted, 2.5D) and a preset or palette picker, including importing the user's own palette. Pixel sheets display with nearest filtering and integer zoom. Every new string goes through `t()` in `en.ts` and `pt-BR.ts`. Nothing else; findings in the viewer are Phase 5.
- **D-29:** Viewer images come from `renderSheet` through the local server and the cache, so what the viewer shows is exactly what export writes and checks read (REND-01). The live in-browser preview stays as a quick-edit mode, marked non-canonical.

Atlas and the gate:
- **D-30:** Adding atlas fields (`lockHash`, `filter`, suggested scale, padding) changes every sheet's manifest hash even though no pixel changes (the manifest hashes decoded RGBA plus normalized atlas JSON, Phase 1 D-10). This ships as one declared atlas-only change in its own pull request: the manifest tool reports the RGBA hash and the atlas hash separately, the pull request proves every RGBA hash is identical and only atlases changed, and the runtime contract version is bumped with `@diorama/runtime` and `@diorama/phaser` updated in the same pull request. "No image changes" stays true. — **Reversibility:** costly — the atlas contract is consumed by games through runtime and Phaser; undoing it needs another contract bump.

Pixel in the game:
- **D-31:** `@diorama/runtime` and `@diorama/phaser` apply pixel settings from the atlas by themselves: the Phaser loader sets nearest filtering on that texture and `roundPixels` on sprites of that sheet; the runtime exposes the same fields to any engine. Nothing is global: a painted sheet in the same game stays smooth. The Phaser test bench (`packages/phaser/demo/`) gains a pixel scene (prop, tile, character).

Render cache:
- **D-32:** One cache per project in `<project>/.diorama/cache/`, ignored by git, content-addressed by source content, style lock, direction, engine version, backend id and options, never a timestamp. Export, check, inspect and the viewer share it. A size cap with eviction of the least recently used entries, and a `cache clear` command.

Order of pull requests:
- **D-33:** Foundation first, pixel visible early. Each pull request does one thing and keeps `main` exporting:
  1. shared base reconciled with NoctAssetForge, and the committed diff map;
  2. `renderSheet` with the cache, Chromium wrapped as a backend, zero image change;
  3. style lock schema, presets and the migration of the sample and fixtures from their tokens, zero image change, in its own pull request (and the atlas-only change of D-30, own pull request);
  4. the pixel package (indexed buffer, indexed PNG), a first pixel prop and tile, fixtures in the gate;
  5. rules knowledge base, `rules search`, findings schema, A1 checks;
  6. tiles and autotile, animated props and effects with their checks;
  7. pixel characters on the rig (templates, per-angle parts, gear);
  8. viewer (New project, nearest, `renderSheet` previews) and the runtime/Phaser pixel settings.
  The planner may reorder within these dependencies (rule writing can run in parallel with render work), but not merge an image-changing step with a zero-change refactor.

NoctAssetForge port (ARCH-08):
- **D-34:** Diorama is the base by default, because the gate and the images depend on it. From NoctAssetForge (`~/Dev/noct-asset-forge-v2`, MIT, owned by the user) comes what is missing (`core/pixel.ts`, rewritten on typed arrays; its `fromShape` needs `document` and is replaced by the pure-TS scanline of D-09) and what is provably better, each case recorded in the diff map with a reason. In this phase the diff map covers the shared base (`asset`, `random`, `color`, `noise`, `packer`, `ui`, `theme`) and pixel; the brush engine waits for Phase 3. The duplicate is deleted in the same pull request that adds the replacement; no `legacy` or `compat` folder.

### Claude's Discretion
- The exact `ArtDirection` interface shape (style-lock fields, templates, checks, rule tags, finishing passes), as long as pixel passes a conformance suite that painted and volume can join in Phase 3.
- The cache key encoding, size cap value and eviction details within D-32.
- The indexed PNG encoder (own code on `apps/cli/png.ts` or a pinned dependency), as long as it is deterministic and writes palette plus tRNS.
- The diff-map method and format (one page per module: same, diverged, missing; keep Diorama, take Noct, or merge).
- How `theme.ts` reads the lock (generated typed file or typed JSON import), within D-01.
- Where the knowledge base lives (for example `rules/` at the repository root) and its file format (Markdown with frontmatter or JSON), as long as the strict schema (RULE-01) and the lint (RULE-04) hold.
- The exact list of the 25 to 35 rules, chosen from the research catalogue (PX, CL, OL, TL) plus pixel animation rules.

### Deferred Ideas (OUT OF SCOPE)
- A lock editing panel in the viewer (palette, ramps, overrides): Phase 5 UI work.
- An explicit, logged `fix` command for exact rules (not in Phase 2 requirements).
- A2 heuristics for pixel (PX-07 jaggies, PX-08 banding, PX-09 pillow shading, PX-11 dither overuse, PX-12 cluster noise), set-level checks and the slop report: Phase 3.
- The brush engine port from NoctAssetForge: Phase 3.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| ARCH-04 | `ArtDirection` plugin interface + conformance suite | Section 10: interface shape, static registry, conformance cases |
| ARCH-08 | NoctAssetForge port by per-module diff map; shared base first; no module twice | Section 11: module-by-module table; duplicates found inside Diorama itself |
| REND-01 | One `renderSheet` for export, checks, previews, thumbnails | Section 1: seam, where it lives, how export.ts splits |
| REND-02 | Content-addressed cache | Section 1: key components, two-level read-set scheme, what `sources.ts` misses |
| LOCK-01 | Machine-readable style lock, schema, presets | Section 4: schema, presets, palette import, licence findings |
| LOCK-02 | Colors only through lock tokens | Section 4: token accessor, lint interplay, zero-change migration |
| LOCK-03 | Lock hashed into cache and atlas; exact re-render | Section 1 and 5: read-set vs whole-lock hash (decision needed) |
| RULE-01 | Rules as short files with mandatory schema | Section 6: file format, fields, location |
| RULE-03 | `rules search` max 5, scoped | Section 6: MiniSearch prebuilt index, `filter` by direction and lock |
| RULE-04 | CI lint of rules | Section 6: licence fields, assistant-text patterns, hidden/bidi characters |
| RULE-05 | Measurable rule has a check; check cites rules | Section 6 and 7: registry-driven test |
| PIX-01 | Typed-array indexed buffer, no browser, bit-exact | Section 2: buffer design, determinism |
| PIX-02 | No gradients, integer transforms only, palette snap | Section 2: API surface that cannot express it |
| PIX-03 | Indexed PNG, binary alpha, nearest end to end | Sections 3, 5, 12: encoder, decoder, atlas, Phaser, viewer |
| PIX-04 | Animated characters from pixel parts on the generic rig | Section 9 (deep): projection, per-angle parts, jitter control, facings, clips |
| CHK-01 | Findings schema | Section 7: schema |
| CHK-02 | Exact A1 checks | Section 7: algorithm per check |
| CHK-08 | Judgment review images | Section 7: review image set |
</phase_requirements>

## Project Constraints (from CLAUDE.md / AGENTS.md)

- Work in a worktree on a branch `<type>/<topic>`; never commit to `main`; checks per touched area: `npx tsc --noEmit -p .`, `npx tsc --noEmit -p apps/viewer`, `npm test`; image gate for anything in `packages/`, `apps/cli/export.ts`, the runner or the sample; `npm run docs:api` for public API changes; `npm run test:docs` for docs. [CITED: AGENTS.md]
- A change must not alter generated images unless that is its point. The committed `tests/gate/exports-manifest.json` diff is the only declaration; it is produced on linux-x64 by CI (`gh run download <run id> -n exports-manifest`), a Mac cannot produce it. [CITED: AGENTS.md "The image gate"]
- Every viewer string goes through `t()` with its key in both `en.ts` and `pt-BR.ts`. [CITED: AGENTS.md]
- Assets stay deterministic: `createRng`, theme tokens, no `Math.random`, no clock. [CITED: AGENTS.md]
- Name engine features as generic capabilities, never one genre's. Skills and guides never name the sample (`tests/docs` fails when they do). [CITED: AGENTS.md]
- Never edit what a command writes: `docs/api/`, generated sheets, `assets/`. [CITED: AGENTS.md]
- New scripts, flags and commands must appear in the docs the way `tests/docs` checks (script names, paths, snippets compile). [CITED: AGENTS.md, docs table row "Docs"]
- Branch protection requires a job named exactly `Types and tests`; if a new CI job is added (macOS pixel portability), it must be in `needs` of that aggregate job. [CITED: AGENTS.md "CI"; .github/workflows/ci.yml `result` job]
- No secrets, tokens or personal data in code, tests, commits or issues. Merge-on-green, parallel worktrees per wave, stop at human checkpoints (user memory "GSD auto execution"). [CITED: AGENTS.md; MEMORY.md]

## Summary

Phase 2 is feasible with **no new runtime dependency except `minisearch` 7.2.0** (already named by research; legitimacy check returned OK, MIT). Everything else is own code on top of what exists: `@diorama/schema` (zod 4, `validate`/`parseJson`), `apps/cli/png.ts` (hand-written PNG codec on `node:zlib`), `scripts/manifest.ts` + `apps/cli/sheet-hash.ts` (already hash decoded RGBA and canonical atlas as **separate** fields `pixels` and `atlas`, so the D-30 "report separately" is a reporting change, not a hashing change), and the rig (`solvePose`, `Camera.project`, `Frame3.facing`, `defineGearAsset`).

The riskiest parts are not the algorithms; they are **seams that the existing code does not have**. (1) `export.ts` renders and writes in one function (`exportSingleAsset`, lines 503-721): the Chromium screenshot goes straight to a file `path`, the atlas is assembled inline from runner metadata, `--trim` re-reads the file. `renderSheet` needs those four stages separated, with zero byte change in what is written. (2) The cache key must see things the current "is this stale" logic deliberately ignores: `sources.ts` follows only relative imports by regex and keys on mtime, never reads `.json`, never follows `@diorama/*`. A cache built on it would serve stale images silently. (3) `decodePng` accepts only 8-bit colour types 2 and 6, and four readers use it (`sheet-hash`, `inspect`, `contact`, `trim`): the first indexed sheet breaks the gate itself, so indexed decode must land in the same PR as the first indexed sheet. (4) LOCK-03 ("re-render exactly the affected sheets") contradicts a whole-lock hash; it needs per-render token read-sets. This is a decision for the user, flagged below.

Two **source facts in CONTEXT.md are wrong or unmet and must be corrected before planning locks them**: (a) the "Red Blob Games autotile article" is a stub whose own text says the author did not write the generated pages that follow it; cite Boris the Brave's Tileset Roundup (corner rule verified) instead. (b) D-04's "refuse if licence unknown" would refuse every Lospec palette the decision names as an example, because Lospec palette pages state an author but no licence (PICO-8, DawnBringer 32, Endesga 32 pages fetched this session); the same applies to rule sources (Derek Yu: "All rights reserved"; Lospec outlines and Slynyrd: no notice). RULE-01/RULE-04 need two distinct licence concepts (the licence of the cited source, and the licence of content stored in the repo). Both go to the user as Open Questions.

**Primary recommendation:** Build in D-33 order, but (i) make `renderSheet` a four-stage pipeline (`backend.render` -> `buildAtlas` -> `postProcess(trim)` -> `write`) with the Chromium screenshot returned as a buffer, (ii) ship indexed-PNG decode with the first indexed sheet, (iii) key the cache on a content hash of the import closure plus an engine content hash plus the lock **read-set**, and (iv) put pixel code in a new `@diorama/pixel` package that imports only `@diorama/core/random` and `/color` (rig composes it, never the reverse), so A1 checks are pure functions over buffers usable by CLI, server, viewer and MCP.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Style lock schema, finding schema, rule schema, render request/cache-entry schemas | Shared contract package (`@diorama/schema`) | - | Imports only zod; every app and script reads JSON through it (docs/ARCHITECTURE.md) |
| Indexed buffer, primitives, ASCII, scanline fill, outline, dither, autotile composer, OKLab math, A1 check functions, review-image generators | Engine library (`@diorama/pixel`, browser-safe, no `node:`) | `@diorama/core` (rng, color) | Pure functions over typed arrays; same code runs in CLI, server worker, viewer later |
| Pixel part sprites per angle, projection of poses to sprite placements, 4/8 facing mirroring, pixel clip sampling | Rig layer (`@diorama/rig`, imports `@diorama/pixel`) | `@diorama/volume` (`Camera`, `Frame3`) | Needs `solvePose`, `Skeleton`, gear catalog types; the dependency edge is rig -> pixel, never pixel -> rig |
| `renderSheet`, backends, cache, source-closure hashing, engine hash | CLI/app layer (`apps/cli/render/`) | `apps/server` imports it | Only CLI/server touch `node:fs`; Chromium and `tsx` module loading live here |
| Deterministic indexed PNG encoder/decoder | CLI layer (`apps/cli/png.ts`) | - | Needs `node:zlib`; engine packages stay free of `node:` |
| Style lock read/generate, palette import, presets, `rules` commands, `cache clear`, `check` additions | CLI layer (small modules with zod I/O) | server runs them as jobs | ROADMAP: new commands as typed modules ready for the Phase 4 registry |
| Rules KB files, compiled MiniSearch index | Repository data (`rules/`) | CLI reads it | Static artifact; also consumed by MCP/viewer later |
| Serving renderSheet output to the viewer | API (`apps/server`) | cache | Behind Host/Origin/token guard and (after 01-13) the sandboxed workspace; serve from cache, queue a job on a miss |
| Nearest filtering, integer zoom, direction/preset/palette pickers | Browser (`apps/viewer`) | server routes | UI only; all strings through `t()` |
| Per-texture nearest filter, per-sprite rounding from atlas fields | Game players (`@diorama/phaser`, `@diorama/runtime`) | atlas contract | Atlas is the contract; runtime stays dependency-free |
| Atlas fields, contract version | Contract (`packages/runtime/src/contract/*` and `packages/schema/src/atlas.ts`, in sync) | exporter writes | `tests/runtime/contract.test.ts` fails when the two drift |

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `zod` | ^4.6.7 (installed) | Lock, rule, finding, render-request, cache-entry schemas | Already behind `@diorama/schema`; reuse `validate`/`parseJson`, no second validator [VERIFIED: package.json dependencies; packages/schema/src/issues.ts] |
| `minisearch` | 7.2.0 | Prebuilt serialized rules index; `rules search` | MIT, 7.5M weekly downloads, source repo lucaong/minisearch; `JSON.stringify(index)` / `MiniSearch.loadJSON(json, options)`; `search(query, { filter })` [VERIFIED: npm view minisearch version -> 7.2.0, license MIT; `gsd-tools package-legitimacy check` -> OK] [CITED: lucaong.github.io/minisearch/classes/MiniSearch.MiniSearch.html] |
| `node:zlib` (built in) | Node 26 | Indexed PNG IDAT | Already used by `apps/cli/png.ts` [VERIFIED: apps/cli/png.ts:7 `import { deflateSync, inflateSync } from 'node:zlib'`] |
| `tsx` | ^4.19.3 (installed) | Import project sheet `.ts` in Node/worker for the pixel backend | Already how every test and command runs [VERIFIED: package.json devDependencies, scripts] |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `playwright` | 1.63.0 (pinned, installed) | Chromium backend | Only when a sheet's direction is `painted` or `volume`; moved off the pixel path [VERIFIED: package.json "playwright": "1.63.0"] |
| `vite` | ^6.4.5 | Serves runner pages to the Chromium backend | Start lazily, only if the Chromium backend is needed (today `export.ts` always starts it) |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Own indexed PNG writer on `png.ts` (~60 lines) | `fast-png` 8.0.0 | STACK.md already says prefer own code; a dependency adds supply-chain surface for 60 lines. Keep own code [CITED: .planning/research/STACK.md "Supporting Libraries"] |
| `node:zlib` deflate | pinned pure-JS deflate (`pako`) | Only needed if the macOS-vs-linux byte comparison of encoded PNGs differs (Open Question 6). The gate hashes decoded RGBA, so bytes do not matter to it. |
| JSON rule files | Markdown + YAML frontmatter | Frontmatter needs a YAML parser; D-01 rejected adding one for the lock, same reasoning applies. JSON reuses `parseJson` and gives the lint exact string fields |
| `piscina` worker pool | `worker_threads` directly | Phase 2 needs one fresh worker per batch, not a pool; the pool is Phase 3 (REND-04). Do not install `piscina`/`@napi-rs/canvas` (spike-only packages live in `scripts/spike-rasterizer/node_modules`) |

**Installation:**
```bash
npm install minisearch@7.2.0 --workspace @diorama/cli   # or root; rules search is a CLI command
```

**Version verification:** `npm view minisearch version` returned `7.2.0`, modified 2025-09-16, license MIT, no `postinstall`. [VERIFIED: npm registry]

## Package Legitimacy Audit

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| minisearch | npm | years (7.2.0 published 2025-09-16) | about 7.5M/wk | github.com/lucaong/minisearch | OK | Approved |
| zod | npm | years | about 476M/wk | github.com/colinhacks/zod | OK | Already installed |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none
No other package is recommended. `fast-png`, `pako`, `pixelmatch`, `@napi-rs/canvas`, `piscina` were considered and are **not** proposed for Phase 2 (they stay `[ASSUMED]` if a plan wants them and must be gated behind `checkpoint:human-verify`). [VERIFIED: `gsd-tools query package-legitimacy check --ecosystem npm minisearch zod`]

## Architecture Patterns

### System Architecture Diagram

```
 agent / person / viewer job
        |
        v
 command module (zod input -> zod output)          style.lock.json --parseJson(lockSchema)--> Lock (+ canonical hash)
   export | check | inspect | style-lock | rules | cache
        |
        |  for each sheet:  renderSheet(request)
        v
 +--------------------------------------------------------------------------------------+
 | key lookup:  A = H(import closure contents, engineHash, backend id+version, options)  |
 |              then entry.reads (lock tokens/fields it used) must equal the current lock |
 |   HIT  -> RenderedSheet {png bytes, atlas}  (no backend started)                      |
 |   MISS -> backendFor(lock.direction)                                                  |
 |      pixel    : worker_threads (fresh module graph) imports sheet.ts -> PixelAsset      |
 |                 draw each cell into IndexedBuffer -> blit into sheet buffer             |
 |                 encodeIndexedPng (palette + tRNS)         [no Vite, no browser]        |
 |      chromium : lazy Vite + Playwright, RunnerLane pages, screenshot -> Buffer          |
 |   buildAtlas(meta, options, lock)  (pure, shared by both backends)                     |
 |   postProcess: --trim (RGBA sheets), --scale N (nearest upscale)                        |
 |   store: <project>/.diorama/cache/{index,blob}, atomic write, LRU eviction              |
 +--------------------------------------------------------------------------------------+
        |
        +--> export writer: assets/<sheet>.png + .json, outDir mirror, removeExtraPages
        +--> checks (pure, over {indices|rgba, palette, atlas, lock}) -> Finding[]  (CHK-01)
        |        exact A1 findings: export prints them and still writes; `check` exits 1 (D-22)
        +--> review images (gray, silhouette, flipped, 1x, side by side, filmstrip, onion)
        +--> server route: GET sheet bytes from cache; on a miss queue an export job (no Chromium per request)
```

### Recommended Project Structure

```
packages/pixel/src/                 @diorama/pixel (imports only @diorama/core/random, /color; no node:, no DOM)
  buffer.ts palette.ts primitives.ts ascii.ts raster.ts outline.ts dither.ts transform.ts
  autotile.ts oklab.ts asset.ts             definePixelAsset, definePixelTileSet
  checks/<rule-slug>.ts                     one pure Check module per A1 check (exports id, rules[], run())
  review/*.ts                               gray, silhouette, flipped, one-to-one, side-by-side, filmstrip, onion
packages/rig/src/pixel/                     imports @diorama/pixel, @diorama/volume (Camera, Frame3), the rig itself
  character.ts parts.ts mirror.ts sampling.ts templates/{16,32,48}/
packages/schema/src/{lock,rule,finding,render}.ts   strict zod schemas (join the existing index.ts)
apps/cli/render/                            render-sheet.ts cache.ts closure.ts engine-hash.ts atlas.ts
  backends/{chromium.ts, pixel.ts, pixel-worker.ts}
apps/cli/commands/                          style-lock.ts palette-import.ts rules.ts cache.ts findings.ts (small modules, zod I/O)
apps/cli/png.ts                             + color type 3 decode and encode
rules/<ID>.json  rules/index.json           KB files and the generated MiniSearch artifact (committed, test proves it is current)
tests/fixtures/pixel/                       good fixtures (gated)
tests/fixtures/pixel-bad/                   bad fixtures + expected-findings.json (gated by hash, expected to fail check)
docs/diffmap/<module>.md                    NoctAssetForge diff map, one page per module
```

`tests/engine/boundary.test.ts` hard-codes the layer list `type Layer = 'core' | 'draw' | 'volume' | 'rig'` and the allowed-import table; adding `pixel` means editing that table (`core <- pixel <- rig`; `pixel` imports only `core/random` and `core/color`), its self-test rows and `scripts/generate-api-docs.ts` (one entry per package, `entry: resolve('packages/rig/src/index.ts')` is the pattern). [VERIFIED: tests/engine/boundary.test.ts:114-139, scripts/generate-api-docs.ts:101]

### Pattern 1: renderSheet as a four-stage pipeline (Area 1)

**What:** Today `exportSingleAsset` (apps/cli/export.ts:503-721) does render, screenshot-to-file, atlas assembly, trim and write in one function. Split it into pure/IO stages so the Chromium backend becomes "stage 1 returning a Buffer".

Facts, all read this session:
- The screenshot is written directly: `await rootHandle.screenshot({ path: outputPath, type: format === 'jpeg' ? 'jpeg' : 'png', ... scale: 'device' })` (export.ts:580-587). Omitting `path` makes Playwright return the buffer; the bytes should be the same ones it would have written [ASSUMED: confirm with `compare-exports` and the gate on the very PR that does this].
- The atlas is built only when `frameCount > 1 || directionCount > 1 || meta.data` (export.ts:596). All 51 sheets in the committed manifest have an atlas (`atlas` is non-null for 45 sample + 6 synthetic) [VERIFIED: node over tests/gate/exports-manifest.json], so no existing gated sheet is atlas-less; a plain `defineAsset` with no frames, directions or `data` still is.
- `--trim` decodes the written PNG and re-encodes **RGBA** pages (export.ts:629-662: `decodePng(await readFile(outputPath))`, `encodePng(...)` with `filter: 'adaptive', level: 9`). A pixel sheet cannot go through it unchanged: either exclude pixel sheets from `--trim` (recommended: pixel sheets are already tight at native 1x and keep stable cell geometry) or write an index-preserving trim. Plan must pick.
- `exportGroupSheet` (`--grid`/`--compact`, export.ts:739-912) renders through a different page (`sheet-runner.html`) and is not per-sheet. REND-01 says "every sheet", so the plan must either wrap it as a second backend method (`renderGroup`, cached under its own key kind) or list it as an explicit exclusion in the PR. Recommended: wrap, because the viewer's thumbnails and `--grid` share the Chromium session.
- `--mockup` (`preview: true`) writes to `review/mockups/`, never to `assets/`; it is an option of the key and the writer, not a separate path.
- Vite and Chromium are started unconditionally in `main` (`ensureServer`, `chromium.launch`, export.ts:1105-1128). For "no browser installed" (success criterion 3) both must start lazily on the first Chromium-backend miss.
- Type check runs first and must keep running for pixel projects (`typeCheckProject`, export.ts:1089).

**Interface (recommended, Claude's discretion):**
```typescript
// packages/schema/src/render.ts  (types are data: usable by CLI, server, MCP)
interface RenderRequest { project: string; sheet: string; options: RenderOptions }
interface RenderOptions { scale?: number; format: 'png' | 'jpeg'; mockup: boolean; trim: boolean; maxPage: number }
// apps/cli/render/backends/*.ts
interface RenderBackend {                       // THE only RenderBackend after Phase 2
  id: 'chromium' | 'pixel';
  version(): string;                            // chromium: playwright version + browser build; pixel: schema version
  open(project: ProjectRef): Promise<BackendSession>;   // lazy Vite/Chromium, or a worker
}
interface BackendSession { render(req: RenderRequest, lock: Lock): Promise<BackendOutput>; close(): Promise<void> }
interface BackendOutput { image: Uint8Array; meta: SheetMeta; reads: LockReads }
```
The spike's `RenderBackend` (scripts/spike-rasterizer/backends.ts) is a *process-level benchmark* interface: `render(sheets: string[], outDir: string, options: RenderOptions): Promise<RenderResult>` returning wall time and RSS, and it shells out to `apps/cli/export.ts`. It cannot be promoted. Rename its type to `SpikeBackend` (or leave the spike frozen and unexported) in the same PR that creates the real one, so only one `RenderBackend` exists (ARCH-08). [VERIFIED: scripts/spike-rasterizer/backends.ts, `export interface RenderBackend { name: 'chromium' | 'napi'; render(sheets: string[], outDir: string, options: RenderOptions): Promise<RenderResult>; }`]

**Cache key (REND-02, D-32).** Components, all by content, never mtime:
1. Import closure of the sheet: sorted `[relative path, sha256(bytes)]`. The existing reader (`createSourceReader`) is the right shape but is **not safe as a key** as it stands: its docstring says "Only relative imports are followed, so the engine (`@diorama/core/...`) and npm packages do not count" and it keys on mtime; its `IMPORT_RE` is `/(?:from|import)\s*['"]([^'"]+)['"]/g`; `resolveLocal` tries only `.ts`, `.js`, `index.ts`, `index.js`, so a `.json` import (the lock) is never followed; `import.meta.glob`, `new URL(..., import.meta.url)` and template-string dynamic imports are not seen. [VERIFIED: apps/cli/sources.ts:1-9, :25, :58-62] A stale hit shows a wrong image with no warning, which is worse than the stale badge. Mitigations: hash contents not mtimes; resolve `.json`; and when a file in the closure contains a dynamic form the regex cannot resolve, fall back to hashing all of `<project>/src/**` (conservative, still correct). For the Chromium backend, Vite's module graph (`server.moduleGraph`, importedModules, transitive) is an exact closure and can be used as a cross-check test [ASSUMED: API shape].
2. Engine hash: the packages are `.ts` source at a fixed version (`@diorama/core` is `"version": "0.2.0"`), so "engine version" must be a content hash of `packages/**/src/**` plus the render-path files (`apps/cli/render/**`, `png.ts`, `trim.ts`, `runner.html`, `sheet-runner.html`). Computed once per process. [VERIFIED: packages/core/package.json]
3. Backend id and backend version: Chromium adds Playwright version, browser build string and `process.platform-arch` (its output is platform-dependent: the manifest is linux-x64 only). The pixel backend adds **no platform** (it is bit-exact, so its cache entries are portable).
4. Options: scale, format, mockup, trim, maxPage, and the sheet id.
5. Lock: see the two-level scheme next.

**Two-level lookup (ccache "direct mode" shape).** Level 1 key `A` = items 1-4 above. `index/<A>.json` lists entries `{ reads, blob }`. `reads` is the set of lock facts that render read: token name -> value, plus lock fields (pixel size, outline, light, facings) -> value. A hit requires every `reads` entry to equal the current lock. `blob/<B>` holds the PNG bytes and the atlas without `lockHash`. Result: editing one token re-renders exactly the sheets that read it; editing nothing a sheet read never re-renders it. The pixel backend records reads exactly because every colour goes through `ctx.palette.index(name)`. The Chromium backend cannot (theme constants are evaluated at module load, once per page); its reads set is "the whole lock" and the theme/tokens file is also in the closure, so a token edit re-renders every Chromium sheet that imports the theme (in practice all). **This means LOCK-03's "exactly the affected sheets" is exact for pixel and coarse for painted/volume in Phase 2.** Decision for the user (Open Question 3).

Eviction (D-32): per-entry `lastUsed` in the index file (do not rely on filesystem `atime`, which noatime mounts freeze), cap default about 512 MB [ASSUMED], evict oldest first on write, deterministic tie-break by key. Writes are temporary file then rename (the pattern `scripts/manifest.ts` already uses), so the viewer's server and a CLI run can share the folder; content addressing makes a lost race harmless.

**Where it lives and who may call it:** `apps/cli/render/` (needs `node:fs`, Playwright, `tsx`). `apps/server` already imports `apps/cli`, so the preview route calls it. `packages/*` never import it. Docs: `docs/ARCHITECTURE.md` "How the export runs" changes in the same PR.

### Pattern 2: pixel buffer and drawing API (Area 2, PIX-01, PIX-02)

**Buffer.** `class IndexedBuffer { readonly width; readonly height; readonly data: Uint8Array }` where `data[y * width + x]` is a palette index and **index 0 is transparent**, so binary alpha is true by construction (PX-03 cannot fail from the engine, only from imports or hand edits). The palette is `Palette { names: string[]; rgb: Uint8Array }` built from the lock in declaration order, at most 255 opaque entries (the schema enforces it for `direction: pixel`). One palette per sheet. Memory: 4096 x 4096 = 16 MB per sheet, fine on 12 GB.

**Token addressing.** Every draw call takes a token name (`'skin.2'`), never a colour. `palette.index(name)` throws a `schema`-style issue `{ code, path, hint }` with a did-you-mean over lock tokens for an unknown name (LOCK-02, same wording as `unrecognized_keys` in issues.ts). A generated `tokens.d.ts` (or a `Token` union exported from the generated accessor) gives agents autocompletion. The read-set of Pattern 1 is recorded here.

**API surface that cannot express a gradient or a fractional move** (PIX-02): there is no function that takes a CSS colour string, a float coordinate, an angle in degrees, or a blend alpha. `set`, `get`, `hLine`, `vLine`, `rect(filled|outline)`, `line` (Bresenham), `ellipse` (integer midpoint ellipse; Noct only has a circle), `floodFill` (4-connected, scanline, explicit stack, no recursion), `mirrorH/V`, `stamp(buffer, x, y)` with integer offsets, `drawMatrix(rows, legend, ox, oy)`, `fillContours(contours, rule, token)`, `dither(region, tokenA, tokenB, level)`, `translate/flipH/flipV/rotate90/scaleInt/crop/pad`. Every numeric argument is validated with `Number.isInteger`; a float is an error with a hint, not a silent `Math.floor` (Noct floors silently, which hides sub-pixel bugs).

**ASCII matrices** (D-09 path 2): `drawMatrix(rows: string[], legend: Record<string, string | null>, ox, oy)`. Differences from Noct's `PixelCanvas.drawMatrix`: reject ragged rows (width mismatch), reject a character missing from the legend (Noct skips unknown chars silently), `.` and space are transparent only if the legend does not redefine them. Legend values are token names, validated against the palette.

**Vector silhouettes** (D-09 path 3): `fillContours(contours: Array<Array<{x:number;y:number}>>, rule: 'nonzero' | 'evenodd', token)` rasterized by scanline with centre sampling: pixel `(x, y)` is filled iff its centre `(x + 0.5, y + 0.5)` is inside under the rule, using a half-open interval on x so adjacent shapes never double-cover or leave a seam. Only `+ - * /` on doubles are used (IEEE-754 exactly rounded, identical on every CPU). Nonzero needs signed crossings accumulated in x order. Noct's `fillPolygon` differs on purpose: it samples at `y + 0.5` but fills `Math.round(nodeX[k])` to `Math.round(nodeX[k+1])` **inclusive**, which paints one extra pixel on one side, is even-odd only, and takes no holes; do not port it. The `pixel` package does not import `@diorama/draw`: the glue that turns `Shape`/`Path` into contours (`shape.toPoints()`, shape.ts:73) lives in the caller. Whether `Path.toPoints()` flattens Bezier segments or returns control points was not verified [ASSUMED]; verify when writing the glue.

**Outline finishing pass** (D-10, PX-06, OL-01, OL-02), `outline(buffer, rule, light)`:
1. Outer outline set = transparent pixels with at least one **orthogonal** opaque neighbour (4-neighbourhood dilation). Noct's `addOutline(color, includeDiagonals = true)` dilates over 8 neighbours, which paints every convex corner as an L-pixel (the "double" PX-06 forbids); do not port its default.
2. Remove redundant L pixels: an outline pixel with exactly two outline neighbours that are perpendicular and whose removal keeps those two 8-connected, **unless** both arms continue straight for at least 2 pixels (a real 90-degree corner of a rectangle). This is the "pixel-perfect" filter. Thresholds are [ASSUMED] and must be calibrated against the good and bad fixtures.
3. Selective (OL-02): per outline pixel, take the outward direction from which orthogonal neighbours are opaque, dot it with the lock's 8-way light; lit side picks the neighbouring fill colour's ramp step +1, shaded side -1, clamped to the ramp ends; the ramp comes from `lock.palette.ramps`. Single: one token. None: skip.
4. The pass is the **last** step of a cell, after parts are composed (D-15), and a property test runs it over random silhouettes asserting the PX-06 check finds zero doubles on its own output.

**Shading helper** (D-11): `shadeByNormal(region, normalFn, ramp, light)` picks a ramp step from `dot(normal, light)` quantized to the ramp length. There is deliberately no distance-to-edge input.

**Dither** (D-13): integer Bayer 4x4 (`[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]`); pixel `(x, y)` takes tokenB iff `level > M[y & 3][x & 3]`, `level` an integer 0..16; tokens must be adjacent entries of one lock ramp, else an error. The existing `BAYER_4X4` in `@diorama/core` is the float form `(v + 0.5) / 16` [VERIFIED: packages/core/src/noise.ts BAYER_4X4]; the integer form avoids float compares.

**Determinism.** Integer arithmetic everywhere in the buffer; no `Math.random`, no clock; randomness only through `createRng(seed)`. Transcendentals (`sin`, `cos`, `acos` in IK) appear only upstream in `solvePose` (Area 9). V8 ships its own fdlibm-derived implementations of these, so results do not depend on the platform libm [ASSUMED: from training; the macOS CI portability job in Section 12 is what proves it for this repo]. `createNoise2D(seed?)` in `@diorama/core` falls back to `Math.random` inside simplex-noise when `seed` is undefined and the determinism lint does not catch it [VERIFIED: packages/core/src/noise.ts `if (seed === undefined) { return baseCreateNoise2D(); }`]: pixel code must not call it unseeded (file as an issue, Area 11).

### Pattern 3: indexed PNG, encoder and decoders (Area 3, PIX-03)

**Format.** IHDR colour type 3, bit depth 8; chunks in order IHDR, PLTE (3 x N bytes), tRNS, IDAT, IEND. For binary alpha with index 0 transparent, tRNS is **one byte** (`0`): PNG says entries beyond the tRNS length are opaque. Write only 8-bit (never 1, 2 or 4): the 60-line writer stays simple and a decoder that handles 8-bit is enough for what Diorama writes. Row filters: `none` or `sub` per row (adaptive over 5 filters buys little on index data); zlib level 6 [CITED: .planning/research/SUMMARY.md "deterministic PNG encode (level 3 for iteration, 6 for release, never 9)"]. Keep the sheet's PLTE in lock declaration order restricted to colours used, so an unrelated lock edit does not shift indices.

**What breaks if you only add the encoder.** `decodePng` rejects everything but RGB/RGBA: the guard reads `if (colorType !== 6 && colorType !== 2) throw new Error(\`RGB and RGBA PNG only (found color type ${colorType}).\`)` [VERIFIED: apps/cli/png.ts:38]. Its readers: `hashPixels` (the gate), `inspect`, `contact`, `trim`. `hashPixels` computes `sha256(\`${size}:\`, pixels)` over RGBA after decoding [VERIFIED: apps/cli/sheet-hash.ts:58-65]. So the PR that writes the first indexed sheet **must** ship decoding in the same commit range:
- `decodePng` gains colour type 3 (8-bit required; accept 1/2/4/8 for reading user swatch PNGs in palette import) and expands palette + tRNS to RGBA 4-channel output, so `hashPixels`, `inspect`, `contact` and the gate see the same representation as before, and a pixel sheet hashes as the RGBA it decodes to.
- Also accept colour types 0 and 4 (grey) for palette-import swatches; reject 16-bit and interlaced with the current error style.
- `trim`: exclude pixel sheets (see Pattern 1).
- Keep the decoded `Decoded.channels` contract (3 or 4); add an optional `indices` + `palette` side field for checks that want the raw indices without a re-quantize.

**Determinism claim to prove, not assume.** Node's `zlib` is Chromium's zlib fork (with SIMD paths on some CPUs); whether `deflateSync` produces byte-identical output on macOS arm64 and linux x64 for the same input and level was not verified [ASSUMED]. The gate does not care (it hashes decoded RGBA), and the "bit-identical on macOS and linux-x64" of success criterion 3 can be read as decoded pixels plus atlas. If byte identity of the **file** is wanted, run the encoder in the macOS portability job and compare bytes; if they differ, either accept decoded identity as the contract (it is D-10's definition) or use stored/fixed-Huffman blocks written by hand.

### Pattern 4: the style lock (Area 4, LOCK-01..03)

**Schema** (`packages/schema/src/lock.ts`, `z.strictObject`): `version: 1`; `direction`; `palette: { source?: { name, author, url, licence, accessed }, tokens: Record<TokenName, '#rrggbb'>, ramps: Record<RampName, TokenName[]> (dark -> light), highlights: TokenName[] }`; `pixel?: { size, exportScale, colors, character }`; `outline: { mode: 'none' | 'single' | 'selective', token?, corners? }`; `light: { direction: 8-way | {x,y,z} }`; `camera`; `scale: { character }`; `facings: 4 | 8`; `overrides: Array<{ target, field, value, reason: string.min(1) }>`. Cross-field rules via `superRefine` with the existing issue codes: every ramp token and highlight must exist, `reason` non-empty (D-06), `direction: pixel` needs at most 255 tokens. Hash = sha256 of `canonicalJson(lock)` (exported by `sheet-hash.ts`) [VERIFIED: apps/cli/sheet-hash.ts `export function canonicalJson`]. Do not add new `SchemaCode` values unless needed; the current union is `'schema.unknown-key' | 'schema.wrong-type' | 'schema.missing' | 'schema.invalid-value' | 'schema.not-json' | 'schema.empty'` [VERIFIED: packages/schema/src/issues.ts:13]. A removed token still in use is a `check` finding about the sheets (D-07), not a schema code.

**Migration with zero image change.** The sample's `theme.ts` is TypeScript: `PALETTES` (about 150 literals), `RAMPS`, and `StrokeStyle`/`Camera`/`VOLUMES` objects built from them. Two inline literals live in `RAMPS`, not `PALETTES` (`accent.dark: '#9e6231'` and `furPale: { lit: '#d8d4e4', ... }`) and must become tokens too. [VERIFIED: examples/soulkeeper/src/theme.ts RAMPS block, read this session]. Recommended approach: a one-shot command imports the project's `theme.ts` with `tsx` (the real values, not regex parsing, which CONCERNS lists as debt), writes `style.lock.json` with **legacy token names kept** (`robeLit`, `robe`, `robeDark`) and ramps as ordered arrays (`['robeDark','robe','robeLit']`), then rewrites `PALETTES`/`RAMPS` in `theme.ts` to read the lock. Stable dotted names (`skin.2`) are for new presets; renaming legacy tokens would change the generated accessor keys every sheet uses, which is a code change in every sheet. Derived colours (`alpha(PALETTES.ink, 0.45)`, `lerpColor`) stay in `theme.ts` (D-03).

**How `theme.ts` reads tokens (D-01 discretion).** Prefer a **typed JSON import** (`import lock from '../style.lock.json'`) plus a small generated `src/tokens.ts`? Two facts decide it: the determinism lint forbids raw colour literals anywhere but `src/theme.ts` (`THEME_FILE = \`${LAYOUT.src}/theme.ts\``; `HEX`, `COLOR_FN` regexes) [VERIFIED: apps/cli/lint.ts:31-36], so a generated file full of hex literals trips it unless exempted; and a plain JSON import types every token as `string`, losing the union of names. Recommended: `theme.ts` imports `style.lock.json` (needs `resolveJsonModule`, Vite handles JSON) and re-exports `PALETTES`/`RAMPS` built by a tiny typed helper `tokensOf(lock)` from `@diorama/core`; a generated `tokens.d.ts` (names only, no colour literals, so the lint is untouched) supplies the `Token` union. This keeps the lint unchanged and the lock the single source. The JSON file must be in the closure hash (Pattern 1) and `resolveLocal` must learn `.json`.

**Collisions to fix in the same PR** (all verified): layout rule 1 allows only `ROOT_DIRS = ['src', 'sheets', 'assets', 'review', 'game']` and `ROOT_FILES = ['STYLE.md', 'README.md', 'diorama.config.json', '.gitignore']` and does not skip dot-folders [VERIFIED: apps/cli/layout.ts:38-39, :152-154], so `style.lock.json` and `.diorama/` both fail `check` today; add them. The root `.gitignore` already ignores `.diorama/` at any depth [VERIFIED: .gitignore "`.diorama/`" line], but `new-project` writes a per-project `.gitignore` that lists only `review/` [VERIFIED: apps/cli/cli.ts newProject `writeFileSync(resolve(target, '.gitignore'), ...${LAYOUT.review}/...)`]: add `.diorama/` to that template. Plan 01-13's write allowlist is `projects/<id>/` (sheets, src, assets, review, game), `.diorama-trash/` and the **repository-root** `.diorama/`; a per-project `projects/<id>/.diorama/cache/` is not listed [VERIFIED: 01-13-PLAN.md must_haves], so either 01-13 is amended to allow `projects/<id>/.diorama/`, or the cache is written by the CLI job (which keeps direct file access) and the server only reads it. `templates/project/src/theme.ts` must migrate too.

**Presets (D-04).** Neutral size presets by measure: `pixel-16`, `pixel-32`, `pixel-48` (character height px), 16 or 32 colours, default outline and light; each is a JSON file under `templates/` validated by the lock schema. Palette choices: (a) built-in ramped palettes authored by Diorama (tokens written **literally** in the preset; any OKLab generation is a dev-time script, so runtime never depends on float libm), (b) public palettes, (c) the user's own.

**Palette import (D-05).** `.hex`: one `rrggbb` per line (Lospec's export). `.gpl`: first line `GIMP Palette`, optional `Name:` and `Columns:`, `#` comments, rows `R G B  Name`. PNG swatches: decode (Pattern 3), collect distinct opaque colours in raster order, refuse more than 256 (it is a picture, not swatches). Ramp proposal, deterministic: convert to OKLab; neutrals (chroma below about 0.02 [ASSUMED]) form one ramp; the rest are ordered by hue angle starting after the largest hue gap, clustered greedily while the hue step stays within about 25 degrees [ASSUMED], each ramp ordered by L with the hex string as tie-break. Report: equal-L ties (CL-02 not strictly monotonic), pairs closer than ΔE_OK about 0.02 (CL-04) [ASSUMED threshold; Ottosson's page gives the matrices, not a JND], ramps shorter than 2 or longer than 9. OKLab (public domain / MIT per its author) [CITED: bottosson.github.io/posts/oklab/]:
```
l = 0.4122214708 r + 0.5363325363 g + 0.0514459929 b      (r,g,b linear sRGB)
m = 0.2119034982 r + 0.6806995451 g + 0.1073969566 b
s = 0.0883024619 r + 0.2817188376 g + 0.6299787005 b
l_,m_,s_ = cbrt(l), cbrt(m), cbrt(s)
L = 0.2104542553 l_ + 0.7936177850 m_ - 0.0040720468 s_
a = 1.9779984951 l_ - 2.4285922050 m_ + 0.4505937099 s_
b = 0.0259040371 l_ + 0.7827717662 m_ - 0.8086757660 s_
```
OKLab runs in checks and import only, never in a render decision.

**Public palettes and licences: a conflict for the user.** I fetched the Lospec pages for PICO-8, DawnBringer 32, Endesga 32 and Sweetie 16: each states an author ("Created by DawnBringer", "Created by ENDESGA", "Palette created by GrafxKid") and **no licence or usage terms**; the submit page only requires non-original palettes be marked with their origin; a Lospec forum post claims palettes are not licensable, which is a user opinion. [CITED: lospec.com/palette-list/dawnbringer-32, /endesga-32, /sweetie-16, /pico-8, lospec.com/palettes/submit] D-04 says "refused if the licence is NC, ND or unknown", so a literal reading refuses all of D-04's own examples. Options for the plan (user decides): (1) ship only palettes with an explicit licence from the author's own page (not yet found; candidates to check: the authors' pages, Lexaloffle's FAQ for PICO-8, DawnBringer's Pixeljoint post, ENDESGA's site) plus Diorama's own built-ins; (2) treat "author states no licence and Lospec hosts it for free use" as a recorded maintainer attestation (`licence: 'none-stated'`, `attestedBy`, date) accepted only with an explicit maintainer decision; (3) never store third-party palettes in the repo, only support import (the user supplies the file and the lock records `source` with `licence: 'user-supplied'`). This is not legal advice (PITFALLS Pitfall 7).

### Pattern 5: atlas fields, manifest tooling, Phaser 4 (Area 5, D-30, D-31, PIX-03)

**Atlas fields (D-08, D-30).** The schema's `meta` is a `z.strictObject` with `mode, frameCount, directions, directionFacings, directionOrder, pivot, data, frameWidth, frameHeight, fps, width, height, scale, format, image, animations, trimmed, pages, ...` [VERIFIED: packages/schema/src/atlas.ts:372-391]. The runtime reader mirrors it with a **second hand-kept table**: `META_KINDS: Record<string, Kind> = { project: 'string', mode: 'string', ..., trimmed: 'boolean', pages: 'array', itemCount: 'number', gap: 'number', cols: 'number', rows: 'number' }` and throws `schema.unknown-key` for any key not in it [VERIFIED: packages/runtime/src/read.ts:99-103, :117-122]. `tests/runtime/contract.test.ts` fails when the two drift. So each new field (`lockHash: string`, `filter: 'nearest' | 'linear'`, `displayScale: number` (suggested integer), `padding: number`) is added in **four places in one PR**: `packages/schema/src/atlas.ts`, the runtime contract types (`packages/runtime/src/contract/atlas.ts`, `AtlasMeta`), `META_KINDS` in `read.ts`, and `CONTRACT` in `contract/version.ts` (currently `1`, bumped to `2`). A newer-contract atlas read by an older runtime is read with a warning and skips `checkAtlas` (read.ts:145-148), so old games degrade gracefully; the bump is needed because *new* games must be able to tell pixel atlases apart. Keep the new fields optional so existing painted sheets can omit `filter` (reader treats absent as linear, today's behaviour). Name the field generically (`filter`, not `pixelArt`).

**Atlas-less sheets (decision).** The JSON is written only for multi-frame, multi-direction or `data`-carrying assets (export.ts:596), so a plain single-image prop has nowhere to put `lockHash`/`filter`, and the Phaser loader would not know to set nearest. Option A: always write an atlas for any sheet of a lock-bearing project (a future manifest `atlas` field stops being null; **the D-30 PR must then add atlases to all currently atlas-less sheets, none exist in the gate today**, so the manifest diff stays "atlas-only"). Option B: keep optional atlases and put `lockHash` only in the cache index; but then a pixel prop cannot carry `filter: nearest` to Phaser. Recommendation: Option A for pixel sheets (they always get an atlas), unchanged for painted. Open Question 4.

**Manifest tooling for D-30.** `hashSheet` already stores `{ pixels, atlas, size }` per sheet, where `pixels` is the sha256 of `"WxH:"` + decoded RGBA and `atlas` is the hash of the canonical, normalized JSON [VERIFIED: apps/cli/sheet-hash.ts:56-65 `hashPixels`; SheetHash fields per summary read]. `diffSets` (sheet-hash.ts:116) reports a changed sheet without saying which half changed. Change: classify each changed sheet as `pixels`, `atlas`, or `both`, and add `scripts/manifest.ts check --expect atlas-only` that exits non-zero if any sheet's `pixels` or `size` differs. That command's output is the D-30 pull-request proof. `manifestSchema` is a strict object with one top-level `platform` and `sets` (version 1) [VERIFIED: packages/schema/src/atlas.ts manifestSchema region]; extend it additively (optional per-sheet fields stay out of the way; a manifest `version: 2` only if the structure changes).

**Pixel fixtures and the gate (not ready today).** `ci.yml` has jobs `test`, `gate`, `result` (the aggregate named `Types and tests`); `gate` exports `tests/fixtures/primitives` always and the sample on engine changes, on ubuntu only [VERIFIED: .github/workflows/ci.yml]. Adding `tests/fixtures/pixel` needs a new export step and a new `--set` in the manifest, committed from the CI artifact (the Phase 1 D-09 loop). Pixel sheets are **platform-independent** (no browser), so hashing them in the `linux-x64` manifest is fine but proves nothing about portability. Recommendation: add a second job on a macOS runner that exports only the pixel fixtures and runs `manifest check --set pixel` (no Playwright needed, so it is cheap) to prove success criterion 3 ("bit-identical on macOS and linux-x64"); put it in `needs` of the `result` aggregate or branch protection ignores it. The manifest's single `platform` field must then become optional per set, or pixel sets move to their own manifest file. Bad fixtures (one per rule, must *fail* check) live in a separate project with an `expected-findings.json`; the gate hashes their sheets, a dedicated test runs `check` on them and asserts the exact finding set, so D-22 exit codes never break the gate job. [ASSUMED: runner label `macos-latest` and its Node 26 availability via `actions/setup-node`; verify when writing the workflow.]

**Phaser 4.2.1 (read from `node_modules/phaser/src` this session).**
- `Texture.setFilter(filterMode)` exists (`textures/Texture.js:605`) and loops `this.source[i].setFilter(filterMode)`; `FilterMode.NEAREST` is exported from `textures/const.js`. Hook: `addSheetTexture` in `packages/phaser/src/loader.ts`, after the texture is added, when `atlas.meta.filter === 'nearest'`: `scene.textures.get(key).setFilter(Phaser.Textures.FilterMode.NEAREST)`. This is per texture, so a painted sheet in the same game stays smooth (D-31). [VERIFIED: node_modules/phaser/src/textures/Texture.js:603-612]
- `GameObject.vertexRoundMode` defaults to `'safeAuto'`; `setVertexRoundMode(mode)` takes `'off' | 'safe' | 'safeAuto' | 'full' | 'fullAuto'`. `'safeAuto'` rounds only when the camera has `roundPixels`; `'safe'` rounds only objects that are not scaled or rotated; `'full'` rounds regardless. [CITED: node_modules/phaser/src/gameobjects/GameObject.js, read before compaction; re-read the exact enum doc when implementing] D-31 wants `roundPixels` on sprites of that sheet and nothing global, so the player must call `sprite.setVertexRoundMode('safe')` for unscaled pixel sprites and `'full'` when the sprite has an integer display scale. The Canvas renderer reads `camera.roundPixels` instead (CanvasRenderer.js ~814/862), so the WebGL-only per-sprite switch is not enough for `Phaser.CANVAS`: document it, and test in the demo with both renderers. Avoid the game-config `pixelArt: true` and `camera.roundPixels`, which are global. Character sprites change texture through `setTexture` (`packages/phaser/src/character.ts:134`), so the settings must be applied on every texture the character swaps to, not once.
- The test bench `packages/phaser/demo/` gains a pixel scene (prop, tile map from the blob mask table, character) and is run with `npm run test:phaser`. [CITED: AGENTS.md]

**Animation holds (D-19).** Atlas `animations` is `Record<string, number[]>` of cell indices [VERIFIED: packages/schema/src/atlas.ts:390 `animations: z.record(str, z.array(num)).optional()`]. A hold is a repeated index (`[0, 0, 1, 2, 2, 2]`) at constant `fps`. This needs **no contract change** and works in Phaser and the runtime today. A true per-frame duration field would ride the same D-30 contract bump; recommend not adding it in Phase 2 unless a clip needs fractional holds.

### Pattern 6: rules knowledge base (Area 6, RULE-01, 03, 04, 05)

**Location and format (discretion).** `rules/<ID>.json` at the repo root, one rule per file, plus one generated `rules/index.json` (the serialized MiniSearch index) committed and verified current by a test (regenerate, compare, same pattern as `docs:api`). JSON over Markdown-with-frontmatter: reuses `parseJson` and `validate`, gives the lint exact string fields, and avoids a YAML parser (the same reason D-01 chose JSON for the lock).

**Fields (RULE-01):** `id` (`PX-06`), `title`, `statement` (one sentence, own words, <= about 160 chars), `why` (full text for `rules show`), `tier: 'A1' | 'A2' | 'J'`, `direction: ('pixel'|'painted'|'volume')[]`, `appliesTo: { size?: [min,max], outline?: string[], tags[] }` (what `search` scopes by), `check: string | null` (the check id that enforces it), `threshold?`, `fix` (hint), `sources: Array<{ title, author, url, accessed: 'YYYY-MM-DD', read: true, sourceLicence: string }>` (min 1; this is the **provenance** licence, any value), `content: { origin: 'original', licence: 'MIT' }` (the licence of the *text stored in the repo*, which is what the denylist guards), `status: 'draft' | 'approved'`, `approvedBy?`.

**Two licence concepts (the key finding).** The sources D-21 names are all copyrighted or unlicensed web pages: Derek Yu's pages carry "Copyright 2019-2021 Derek Yu. All rights reserved" (pixelart.html, "PIXEL ART TUTORIAL: BASICS"; pixelart2.html, "PIXEL ART: COMMON MISTAKES", covering pillow shading, too many similar colours, naive colouring; it does **not** discuss banding or jaggies, so PX-07/08 must cite other sources); the Lospec "Pixel Art Outlines Tutorial" (skeddles, 2016-04-03) and Slynyrd's Pixelblog 1 (Raymond Schlitter, 2018-01-16) show no licence notice. [CITED: derekyu.com/makegames/pixelart.html, /pixelart2.html; lospec.com/pixel-art-tutorials/pixel-art-outlines-by-skeddles; slynyrd.com/blog/2018/1/10/pixelblog-1-color-palettes] Facts and techniques are not copyrightable, and a rule restated in Diorama's words with a citation is fair practice, so storing `sourceLicence: 'all-rights-reserved'` as provenance is honest and correct, but a RULE-04 lint that rejects "unknown/NC/ND" **source** licences would reject every rule. Apply the denylist to `content.licence` (the stored text) and require `sources[].sourceLicence` to be present (any value, including `'none-stated'`), plus a lint that no rule `statement`/`why` shares a long verbatim span with its source (no stored copy; checked by the maintainer review, since the lint cannot fetch). Matches PITFALLS Pitfall 7 [CITED: .planning/research/PITFALLS.md]. Open Question 5.

**Lint (RULE-04), a CI test at `tests/docs/rules.test.ts` (the `docs` suite already checks links, paths and snippets):** schema valid; ids unique and filename equals id; `sources` non-empty with a parseable URL and ISO date; `content.licence` not in `{NC, ND, unknown, ''}`; rejects text that reads as assistant output ("As an AI", "I cannot", "Certainly"); rejects invisible and bidirectional characters (U+200B-U+200F, U+202A-U+202E, U+2066-U+2069, U+FEFF) in every string, because a rule file is read by agents and is an injection surface (Security Domain); `check` present for every `A1` rule and the named check exists in the registry, **and the reverse** (every registered check lists at least one rule id that exists) (RULE-05); `index.json` current.

**Search (RULE-03, D-23).** MiniSearch config: `fields: ['id','title','statement','tags']`, `storeFields: ['id','tier','check','direction','sizeMin','sizeMax','outline','statement','source']`, `searchOptions: { boost: { id: 3, title: 2 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' }` [CITED: lucaong.github.io/minisearch API: `fields`, `storeFields`, `boost`, `prefix`, `fuzzy`, `combineWith`, `filter`]. Scope with `filter: (r) => r.direction.includes(lock.direction) && inRange(lock.pixel.size, r.sizeMin, r.sizeMax) && ...`. Result: `slice(0, 5)`, ordered by score then id (deterministic). Because `loadJSON` needs the same `tokenize`/`processTerm`/`extractField` options that built it, export one `rulesIndexOptions` constant used by both the builder script and the loader. Output text and `--json`, `--json` validated by a zod output schema (Phase 4 reuse). `rules show <id>` prints `why` and sources; unknown id errors with did-you-mean.

**Rule list.** Choose 25 to 35 from the research catalogue (PX-01..06, PX-10; CL-02, CL-04; OL-01, OL-02; TL-01, TL-03, TL-04; AN-01..03) plus judgment rules (J: gray-value read, silhouette read, flip read, 1x read, set cohesion) [CITED: .planning/research/FEATURES.md rule catalogue]. A1 rules must each name a check; A2-only rules (PX-07/08/09/11/12) are written as `status: approved` knowledge with `check: null` and tier A2 **only if** the lint allows a null check for A2 (RULE-05 says "measurable rule has a check"), otherwise defer them with Phase 3. Recommend deferring: Phase 2 ships what it can enforce.

### Pattern 7: checks and findings (Area 7, CHK-01, 02, 08)

**Finding schema (`packages/schema/src/finding.ts`, D-24):** `{ rule: string, tier: 'A1'|'A2'|'J', sheet: string, cell?: number|string, frame?: number, x?: number, y?: number, measured: number|string, threshold: number|string, hint: string, override?: { reason } }`. A report is `{ version: 1, findings: Finding[], overrides: Override[] }`. Findings are declared deviations when an override matches (D-06); they are listed, not counted as failures.

**Where.** Pure functions `check(input: CheckInput): Finding[]` in `@diorama/pixel/checks/*`, each exporting `{ id, rules: string[], run }`. `CheckInput = { indices: Uint8Array, width, height, palette, cells: CellRect[], atlas, lock }` for pixel sheets. Reading PNG/atlas from disk and printing is `apps/cli` only. The existing `inspect` (`apps/cli/cli.ts`, about lines 760-1040) is PNG-pixel-based with `qualityOf` (value spread, tone levels, ink share, accent share): leave it, add the pixel checks beside it, and make `inspect` for a pixel sheet call the same functions. Exit codes (D-22): export always writes and prints; `check` exits 1 on any open A1 finding or an override with empty `reason`.

**Algorithms (all integer or fixed-threshold; per cell unless stated).**
- PX-01 palette closure: every decoded RGB of an opaque pixel is in the lock palette; message lists the first offending x,y and the nearest token. For indexed sheets compare PLTE to the lock (a PLTE colour not in the lock is the finding) and every index is `< PLTE.length`.
- PX-02 budget: count of distinct used indices <= `lock.pixel.colors`.
- PX-03 binary alpha: every alpha is 0 or 255 (decode of tRNS: only index 0 may be < 255).
- PX-04 integer grid: sheet and cell sizes are multiples of `exportScale`; for a `--scale N` export, every NxN block is uniform (downsample test: reconstructing from 1/N must equal the image). A fractional scale or mixed block sizes fails.
- PX-05 orphans: connected components of opaque pixels by 8-connectivity; a size-1 component whose token is not in `lock.palette.highlights` fails with its x,y (D-27, no heuristic). Components touching a cell border are tested within the cell only.
- PX-06 doubles: an L-corner in a 1 px line: an outline-token pixel with exactly two 4-neighbours in the outline set, perpendicular, where the diagonal between them is also the same line token. Equivalent to "removing it keeps the two neighbours 8-connected" (the pixel-perfect filter), the same predicate the outline pass uses, so the pass output is check-clean by construction. [ASSUMED: calibrate against fixtures.]
- PX-10 thin protrusions: a 1 px wide run of opaque pixels of length >= 3 attached to a larger mass at a corner and not part of the outline set (threshold from the rule file).
- CL-02 monotonic: for each ramp, OKLab L strictly increases along the declared order (tolerance 0); report the first violating pair. CL-04 near-duplicates: any two tokens with ΔE_OK below the rule threshold (about 0.02 [ASSUMED]) outside one ramp-adjacent pair.
- OL-01 thickness: every outline run is exactly 1 pixel thick in the orthogonal direction across its edge (a 2x2 outline block fails).
- TL-01 wrap: for a tile declared tileable, column 0 against column W-1 and row 0 against row H-1 (continuity at the seam): the pair of facing edge pixels are both opaque or both transparent, and equal tokens where the tile declares `seamless`. TL-04 shared edges: for each pair of tiles whose masks share an edge, their facing edge pixel rows are equal. TL-03 coverage: the set of masks present equals the set the connect mode requires (16 edges, 47 blob); lists the missing masks.
- AN-01 loop closure: `frame[N-1]` to `frame[0]` differs by at most the same per-frame delta as any consecutive pair (exact: for a clip declared looping with a hold, `frame[N-1] != frame[0]` as images, and the interpolant `t = N/N` equals frame 0 by the clip clock, so the checked claim is that the **drive pose at t=1** equals t=0, which the existing `checkClip` already does for rigs [VERIFIED: packages/rig/src/verify.ts, "The action contract"]); for pixel props compare decoded cells. Transition endpoints equal stills pixel for pixel; every frame passes PX-01/03; AN-02 foot slide and AN-03 bone length reuse `checkClip`'s numbers.
- 1px jitter without pivot explanation: for consecutive frames, if the opaque bounding box origin moves by exactly 1 px and the declared pivot did not move, report; frame-to-frame centroid steps <= 1 px with no pivot change are the signal (threshold in the rule).

**Review images (CHK-08, D-26).** Pure functions over the buffer returning a new `IndexedBuffer` or RGBA: gray (OKLab L to 8-bit), silhouette (opaque -> one token on neutral), flipped (`flipH`), 1x (identity, no filter), side-by-side (a vs b, integer gap), filmstrip (all frames of a clip in a row), onion skin (frames n-1 and n+1 tinted with two tokens under frame n; tint colours are tokens). All written by the CLI to `review/` (an existing allowed layout dir), deterministic, and indexed so their palettes are tiny.

### Pattern 8: tiles, blob 47 and Wang 16 (Area 8, D-12, TL-01/03/04)

**Reuse the existing tile contract; do not add a parallel one.** `connect: 'edges' | 'corners' | 'none'`, `maskBits`, and `tiles: [{ frame, mask, variant }]` already exist; `masksOf` gives 16 masks for edges and 15 for corners [VERIFIED: packages/volume/src/scenery.ts:490-494 per prior read; packages/runtime/src/contract/atlas.ts `PieceTile {frame, mask, variant}`]. So: Wang 16 = existing `connect: 'edges'` (4 edge bits, 16 tiles). Blob 47 = add `connect: 'blob'` with 8 `maskBits` (N, NE, E, SE, S, SW, W, NW) and a reduction rule. A new enum value is a schema + runtime + `read.ts` change, so it rides the **same D-30 contract bump** if it lands in that PR, or a second bump otherwise: sequence so only one bump happens (put the `blob` value in the D-30 PR even though no tile uses it until PR 6).

**Reduction (verified source).** A blob tile's 8-bit neighbour mask reduces to the 47 canonical masks by clearing a corner bit unless **both** adjacent edge bits are set. Boris the Brave's Tileset Roundup states the blob set is "47 tiles solid + 1 empty" and that a corner matters only when both its adjacent edges are filled. [CITED: boristhebrave.com/2013/07/14/tileset-roundup, updated 2025-08-09] **Do not cite `redblobgames.com/articles/autotile/`**: the page says the author did not write the generated experiments that follow, so it fails the "primary source actually read" bar of D-21. CONTEXT.md names it; correct it before planning. Sanity count to unit-test: with bits N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128 and the reduction above, the distinct results of `reduce(0..255)` number exactly 47, and 0 (the isolated tile) is one of them; the empty tile (no ground) is separate and not a mask. [VERIFIED: ran the reduction in node this session, printed `47 true`]

**Quadrant composition (D-12).** Even tile size S (16, 32). Each of the four quadrants (NW, NE, SW, SE, S/2 square) is drawn in **5 states** determined by its two adjacent edge bits and corner bit: inner (both edges set, corner set), edge-A, edge-B, outer corner (neither edge), inner-corner notch (both edges set, corner clear). The compose step for each of the 47 masks copies the matching quadrant state into each quadrant: 4 x 5 = 20 small sprites drawn instead of 47 full tiles. Deterministic, pure integer, no rotation (quadrants are drawn, not rotated, per D-15's no-pixel-rotation spirit; mirrored where the art is symmetric and the asset allows). Odd sizes are an error with a hint. The mask-to-frame table is written into the atlas `tiles` exactly as scenery pieces do now.

**Checks fall out of the composer:** TL-03 coverage compares the generated mask set to the required set; TL-04 verifies that the edge-pixel columns of neighbouring quadrants agree (the composer's seam contract); TL-01 wrap applies to repeating fill tiles.

### Pattern 9: pixel characters on the generic rig (Area 9, PIX-04, D-15..D-20)

STATE.md flags "PIX-04 has no research coverage"; this section is the research. It is derived from reading the rig, not from prior art, so confidence is MEDIUM and the first plan in this area must be a **spike with a measurable exit** (below).

**What the rig gives (read this session).**
- `solvePose(skeleton: SkeletonSpec, frame: Frame3, drive: Drive = {}): Pose` returns joints and chains as 3D points in the character's frame ([forward, side, up]) [VERIFIED: packages/rig/src/pose.ts:112].
- `Frame3` carries `facing`; `facingYaw(index, count)` and `directionName(index, count)` give the yaw and the name (4 directions: S, W, N, E; 8 add the diagonals) [VERIFIED: packages/volume/src/frame.ts:108, :113]. `Camera.project(p: Vec3): Point` maps a 3D point to the image plane and `Camera.depth(p: Vec3): number` gives the sort key [VERIFIED: packages/volume/src/camera.ts:92, :100].
- `Skin = (object: StageObject, pose: Pose, kit: SkinKit) => void` draws a volumetric body into a `Stage` [VERIFIED: packages/rig/src/character.ts:39]; it is DOM/canvas based, so a pixel character needs its **own skin kind** that returns placements, not a `Skin`.
- Gear: slots are `'head' | 'chest' | 'pelvis' | 'back' | 'shoulder' | 'upperArm' | 'forearm' | 'hand' | 'thigh' | 'shin' | 'foot'` [VERIFIED: packages/rig/src/gear.ts:99]; the data model is `OutfitData`/`GearCatalog` (JSON) and `defineGearAsset` (D-20).

**Design (what to build).**
1. `PixelPart`: `{ slot, sprites: Record<angleIndex, IndexedBuffer>, anchor: Record<angleIndex, {x, y}>, angleStep: 45 | 22.5, mirrorOk: boolean }`. A part is drawn for a set of bone angles, not rotated. `PixelPartInfo` reuses `Omit<PartInfo, 'part'>` so catalogs, `slotsOf`, `slotFrame` and sockets keep working (D-20).
2. Per frame: `pose = solvePose(skeleton, frame, clip.drive(t))`, for each part take the bone's two endpoints, project both with `Camera.project`, compute the **screen-space bone angle** `atan2(dy, dx)`, snap to the nearest drawn angle (`round(angle / step)`), look up the sprite and place it at the rounded projected joint plus the sprite's anchor. Use `Camera.depth` of the part's anchor joint as the layer sort key (the rig supplies layer order, D-20). Part angles are computed in the **projection**, not 3D, so the sprite always matches what the eye sees.
3. **Rounding for stability (the jitter rule).** Round the root once per frame (`rootX = round(project(root).x)`), then every joint as `round(project(joint) - project(parent))` relative to its parent's rounded position, never each joint absolutely. This keeps limb lengths constant in integer space and stops one joint flipping a pixel while its parent does not. `Math.round` on a value exactly at x.5 is deterministic in V8 (round half up); avoid `-0` by `|| 0`.
4. **Facings (D-17).** Default 4 (S, N, E, W), W = horizontal mirror of E when the part's `mirrorOk` and the asset allow; 8 optional. Mirroring is an integer column flip of the composed cell, applied **before** the outline pass only if the outline is symmetric under mirror (selective outline with a light direction is not: re-run the outline pass on the mirrored cell with the light mirrored). Handedness flaw: asymmetric parts (a sword held right) must declare `mirrorOk: false`, which forces a drawn W.
5. **Clip sampling (D-19).** Do **not** sample at the existing `t = frame / frames` for a high frame count. Add a pixel sampling object `{ frames: number, holds: number[] }` per clip: choose `frames` key times (a walk in 4 to 8) and emit the atlas `animations` array with repeated indices for holds [VERIFIED: contract needs no change, Pattern 5]. A sampling that lands two consecutive frames within 1 px of each other is a jitter finding, not a feature.
6. **Outline after compose (D-15).** Compose all parts into one `IndexedBuffer` per cell, then run `outline(buffer, lock.outline, lock.light)`. Never outline parts separately (it produces inner lines and doubles).
7. **Check for too-far angles (D-16).** For every clip frame and part, compute `|boneAngle - nearestDrawnAngle|`; warn above half the step plus a margin (rule threshold), and list the part and frame. Because the check runs on `solvePose` output it needs no image.
8. **Templates (D-18).** Neutral mannequin part templates at 16, 32 and 48 px, per facing, as **ASCII matrices with token legends** committed as `.ts` data in `packages/rig/src/pixel/templates/<size>/`; all tokens come from a built-in neutral ramped palette so they pass PX-01 under any lock that maps the same token names (templates declare the token roles they use, e.g. `skin.1..3`, and a lock must provide them; validate at load). Authoring 3 sizes x 4 facings x (head, torso, 2 arms, 2 legs, hand, foot) at the angle steps is **the largest authoring cost in the phase** (rough count: 8 parts x 8 angles x 3 facings drawn + mirrored x 3 sizes = hundreds of small matrices). Plan it as its own wave, start with 32 px (the middle preset), prove the pipeline, then derive 16 and 48; consider generating the 8-angle set for limbs from 3 drawn angles plus 90-degree-safe mirrors (still no pixel rotation). [ASSUMED: effort estimate.]

**What not to do.** No per-pixel rotation (RotSprite and friends) and no "render 3D then pixelate": those are what D-15 locks out and are what makes noise (pixel jitter, banding) a hard problem. Do not run `drawCharacterFrame`/`Stage` (volume, DOM-based) for pixel characters.

**Where it lives.** `packages/rig/src/pixel/` imports `@diorama/pixel` (`IndexedBuffer`, `outline`, `stamp`), `@diorama/volume` (`Camera`, `Frame3`) and the rig's own `solvePose`/`Skeleton`/gear types, and exports `definePixelCharacter`. Register it as a pixel asset kind so the pixel backend can call it without a browser. `defineCharacterAsset` (character.ts) builds sheets, manifest, sockets (`socketTable`) and checks (`checkClip`, `checkGrips`); reuse the manifest/socket/check construction by factoring the non-drawing half out of it, not by copying it (ARCH-08).

**Spike exit criterion (first plan of Area 9).** One 32 px character, 4 facings, an idle (2 frames, hold) and a walk (6 frames), one weapon on a socket, exported by the pixel backend with no browser, passing PX-01/03/05/06 and OL-01 and AN-01, and the frame-to-frame jitter check, with `solvePose` untouched. If the check for too-far angles fires on the stock walk, increase drawn angles for limbs to 22.5 before touching the rig.

### Pattern 10: the ArtDirection plugin and conformance suite (Area 10, ARCH-04)

**Shape (discretion, recommended).** A **static registry**, not dynamic loading (the packages are private source, so there is nothing to discover at run time):
```typescript
// packages/pixel/src/direction.ts is the pixel implementation; the interface lives in @diorama/schema as DATA + a TS type in apps/cli
interface ArtDirection {
  id: 'pixel' | 'painted' | 'volume';
  lockFields: ZodType;                      // the direction-specific part of the lock
  presets: PresetRef[];                     // templates/ presets for New project
  backend: 'pixel' | 'chromium';            // which RenderBackend renders it
  templates: TemplateRef[];                 // part templates, tilesets
  checks: CheckModule[];                    // pure check functions (CHK-02)
  rules: RuleTag[];                         // which rule tags apply (search scope)
  finishing: FinishingPass[];               // outline, dither, ...
}
```
`apps/cli/render/` and the check runner ask `directions[lock.direction]`; no `if (direction === 'pixel')` outside the registry (ARCH-04). `painted` and `volume` register in Phase 3 with the same interface; in Phase 2 they may be a thin entry that returns the Chromium backend and no checks, so the suite can already assert "unknown direction fails with a hint".

**Conformance suite (D-25), in `tests/cli/direction/*.test.ts`** (`tests/run.ts` has a fixed `SUITES` list and reports a test file outside a suite folder as an error [VERIFIED: tests/run.ts:10-11, :22], so put new tests under an existing suite instead of inventing a new folder; it needs export and `check`, so it belongs with the cli suite, the pure checks go in `tests/engine/`): parameterized over registered directions. For each direction: (a) every good fixture exports and `check` returns zero A1 findings; (b) every bad fixture produces **exactly** the findings listed in its `expected-findings.json` (rule id, sheet, cell), no more, no fewer (this is the "fail exactly on that rule" requirement, and it also catches an over-eager check); (c) every rule with `tier: 'A1'` has at least one bad fixture and one good fixture covering it (computed from the registry, so a new rule without a fixture fails the suite); (d) every registered check cites at least one existing rule (RULE-05 reverse); (e) lock schema accepts each preset. Adding a direction in Phase 3 adds one registry entry and its fixtures, and (a)-(e) run with no suite change.

### Pattern 11: NoctAssetForge diff map (Area 11, ARCH-08, D-34)

Method and format (discretion): one Markdown page per module at `docs/diffmap/<module>.md` with a status (`same`, `diverged`, `missing`), the decision (`keep Diorama`, `take Noct`, `merge`) and a one-line reason; an index page lists them. Produced with `diff -u` between `packages/core/src/<file>.ts` and `~/Dev/noct-asset-forge-v2/core/<file>.ts` (Noct is **not a git repo**, so no history; the diff is the evidence). Findings from the diff this session:

| Module | Status | Decision and reason |
|--------|--------|---------------------|
| `asset`, `random`, `color`, `packer`, `ui` | same apart from naming and doc comments, with three exceptions below | Keep Diorama |
| `asset` | Diorama requires `frameIndex`/`frameCount` and adds the `data` role note | Keep Diorama |
| `random` | Noct's `createRng` falls back to `Date.now` without a seed; Diorama's throws | Keep Diorama (determinism rule; a clock default is exactly what Phase 1 D-18 forbids) |
| `noise` | Noct adds `createNoise3D`, `FbmOptions`, `fbm2D`, `mapRange`, `clamp`, missing in Diorama | Merge on demand: take only what pixel code uses (likely none in Phase 2); record the rest as "missing, not needed yet" |
| `theme` | Noct has `defineTheme`; missing in Diorama | Superseded by lock tokens (LOCK-02): do not port |
| `pixel` | missing in Diorama; Noct's is a string-grid `PixelCanvas` of about 460 lines whose `fromShape` needs `document` and whose polygon fill uses `Math.round` and even-odd only, `addOutline` is 8-neighbour, `ditherRect` uses `BAYER_4X4` | Take the idea, rewrite on typed arrays (Patterns 2); do not copy the code |
| `volume`, `rig` | largely diverged forks (line-diff counts: rig `gear.ts` 273, `verify.ts` 351, `character.ts` 104, `navigation.ts` 124, most others 2-10); `rig/grip.ts` exists only in Diorama | Diorama is the base; any Noct feature goes in per feature, not per file |
| brush engine | out of scope | Phase 3 |

**Duplicates inside Diorama that ARCH-08 ("no module twice") also covers, found this session:** `BAYER_4X4` exists in `@diorama/core/noise.ts` and again in `apps/cli/runner.html` (with `snapAlpha`/`bayerDitherAlpha` and `applyEdgeMode`); `RenderBackend` exists in the spike harness. Fold the first two into the same PRs that touch them (D-34: delete the duplicate in the PR that adds the replacement). `createNoise2D()` unseeded uses `Math.random` and the determinism lint does not catch it [VERIFIED: packages/core/src/noise.ts]; file an issue (out of scope, AGENTS.md "stay in scope"), but pixel code must always pass a seed.

### Pattern 12: viewer and server (Area 12, D-28, D-29)

- **New project dialog:** `apps/viewer/src/modals/new-modal.tsx` (about 436 lines) has tabs `new-project | new-asset | export`, a `FormState`, and a `cliLine` that mirrors the npm script it will run. Add a direction picker (pixel, painted, 2.5D), a preset picker (the neutral size presets) and a palette picker with import (file input accepting `.hex`, `.gpl`, `.png`). The dialog's `cliLine` and `cli-args.ts` must emit the new flags so the job runs the same command a person would. Every new string goes through `t()` in `en.ts` and `pt-BR.ts`; `tests/viewer` has a key-parity check [ASSUMED: confirm the exact test name; AGENTS.md states the rule].
- **Nearest filtering:** the `pixelated` utility (`apps/viewer/src/styles/app.css:154`) is already applied to **all** sheets (`asset-thumb.tsx`, `trimmed-image.tsx`, `icon-details.tsx`, `scene-canvas.tsx`) [VERIFIED by grep earlier this session]. D-28 says "pixel sheets display with nearest filtering and integer zoom": so the work is to make it **conditional** on the atlas `filter` (or the project's lock direction), leaving painted sheets smooth, and to snap the zoom to integers for pixel sheets. Changing painted sheets from nearest to smooth is a visible behaviour change; decide it explicitly (Open Question 8) and show screenshots in English and Portuguese per AGENTS.md.
- **Server route:** `apps/server/src/app.ts` (Hono) already serves `/__api/{server,assets,projects,asset-files,delete,restore,...,jobs,events}` behind the guard in `guard.ts` (Host/Origin/token cookie). Add `GET /__api/preview/<projectId>/<assetId>` that calls `renderSheet` **cache-only**; on a miss it returns 202 and queues an export job (the existing jobs system) rather than launching Chromium per request. It depends on 01-13's `projectId`/`assetId` and `createWorkspace` (only `workspace.ts` may import `node:fs` in `apps/server/src` there), which has **not shipped**; until it does, the route cannot be built to spec. Sequence PR 8 after 01-13, or build the route against the 01-13 API names and gate the PR on it. Image bytes are served with `Content-Type: image/png`, `X-Content-Type-Options: nosniff`, and the id validated by `assetId()`, never a path.
- **Live preview (D-29)** stays as quick-edit, labelled "not canonical" through `t()`; the canonical image is the cache's.
- **Cache write location:** see Pattern 4 collision list.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Text search over rules | Own tokenizer/scorer | `minisearch` 7.2.0, serialized prebuilt index | Prefix, fuzzy, field boost, `filter` and `loadJSON` exist; own scorers drift |
| Schema validation and issue codes | Another validator or ad hoc `if` chains | `@diorama/schema` `validate`/`parseJson` | Phase 1 D-19: one `{code, path, hint}` shape; the viewer and MCP read it |
| Canonical JSON for hashing | New serializer | `canonicalJson` / `hashSheet` in `apps/cli/sheet-hash.ts` | Already what the gate uses; two hashers would disagree |
| PNG chunk framing, CRC32, filters | A second PNG writer | Extend `apps/cli/png.ts` (`crc32`, `encodePng`) with colour type 3 | One codec, one set of tests; add PLTE/tRNS only |
| Deflate | Custom Huffman | `node:zlib` `deflateSync` (level 6) | Standard; only revisit if byte identity across platforms is required and fails |
| Atomic cache writes | Lock files | write temp + `rename` (as `scripts/manifest.ts` does) | Content-addressed entries make races harmless |
| Import-closure discovery | New regex scanner | Extend `createSourceReader` (content hash, `.json`) and cross-check with Vite's module graph | Two scanners drift; the existing one is shared with the catalog and `--changed` |
| Fractional-colour handling | Float blends in pixel code | Token indices and `ramp[step]` lookups | The API cannot express a gradient (PIX-02), so there is nothing to forbid |
| Ordered dither | New matrices | The Bayer 4x4 constant, one definition (integer form) | `BAYER_4X4` is already duplicated (ARCH-08) |
| Contract drift detection | Manual sync | `tests/runtime/contract.test.ts` (fails when schema and runtime types differ) | Already enforces both directions |
| Pose solving, IK, projection | Pixel-space skeleton | `solvePose`, `Camera.project`, `Camera.depth`, `facingYaw` | The whole point of PIX-04 is the generic rig |
| Gear/outfit model | Parallel pixel gear system | `OutfitData`, `GearCatalog`, `defineGearAsset` | D-20 |
| Autotile theory | Re-derive masks | Boris the Brave blob rule + existing `masksOf`/`tiles` contract | Corner rule is subtle (a corner counts only if both edges are set) |
| Palette licence knowledge | Guess | A `source` record with `licence` and an explicit maintainer decision | Lospec states no licence; see Open Question 1 |

**Key insight:** every Phase 2 module is small if it **narrows an existing seam** (png.ts, sheet-hash.ts, sources.ts, schema, rig pose) and large if it re-implements one beside it. The traps are the places where a second copy would silently diverge.

## Common Pitfalls

### Pitfall 1: A stale cache hit that shows a wrong image
**What goes wrong:** The cache serves a sheet after a change the key did not see: an edit to `style.lock.json`, to an `@diorama/*` engine file, to a `.json` import, or to a file reached by a dynamic import.
**Why it happens:** `sources.ts` follows relative imports only, by regex, keyed on mtime, and says in its own header that engine packages "do not count". The old behaviour was safe because a stale sheet only showed a badge and `--changed` was advisory.
**How to avoid:** content hashes, `.json` resolution, engine content hash, lock read-set (Pattern 1); a test that edits each kind of input and asserts a miss; a test that an unrelated edit asserts a hit; `cache clear` documented.
**Warning signs:** a viewer thumbnail that differs from a fresh export of the same sheet (add that comparison as a test over the fixtures).

### Pitfall 2: The gate breaks on the first indexed sheet
**What goes wrong:** `decodePng` throws on colour type 3; `hashPixels`, `inspect`, `contact`, `trim` all fail.
**How to avoid:** ship indexed decode (expanding PLTE and tRNS to RGBA) in the PR that writes the first indexed sheet; unit-test round trip index -> PNG -> RGBA equals direct expansion; keep painted sheets RGBA so no existing hash moves.

### Pitfall 3: "Zero image change" PRs that change an atlas
**What goes wrong:** adding `lockHash` or `filter` changes every `atlas` hash; reviewers see a red gate and cannot tell harmless from harmful.
**How to avoid:** the atlas-only PR (D-30) with `manifest check --expect atlas-only` proving `pixels` and `size` are equal for every sheet; do not mix with the lock migration or `renderSheet` PRs (D-33).

### Pitfall 4: Theme migration moves a pixel
**What goes wrong:** two sample literals live outside `PALETTES` (`accent.dark '#9e6231'`, `furPale lit '#d8d4e4'`), and `parseColor` falls back **silently to black** for unknown strings, so a mistyped token yields a black fill, not an error.
**How to avoid:** the migration command round-trips by importing the real theme with tsx and asserting every exported colour equals the lock-derived colour string-for-string before rewriting; the image gate then confirms. Make token lookup throw on unknown names. [VERIFIED: examples/soulkeeper/src/theme.ts RAMPS; `parseColor` fallback read earlier this session in packages/core/src/color.ts]

### Pitfall 5: Layout rules reject the new files
**What goes wrong:** `check` fails on `style.lock.json` and on `.diorama/` in a pixel project, and the lint trips on generated hex literals.
**How to avoid:** extend `ROOT_FILES` and the dot-folder handling in `layout.ts`; add `.diorama/` to the per-project `.gitignore` template; keep colour literals out of generated TS; reconcile with 01-13's write allowlist (Pattern 4).

### Pitfall 6: The pixel backend caches module state
**What goes wrong:** importing a sheet `.ts` in a long-lived process reuses a stale module graph after the user edits `src/`.
**How to avoid:** one `worker_threads` Worker per batch, `execArgv: ['--import', 'tsx']`, created fresh and terminated after the batch; never `import()` project code in the main process. [ASSUMED: tsx hook through `execArgv` works in workers on Node 26; verify in the first spike]

### Pitfall 7: Phaser rounding is camera-gated and scale-gated
**What goes wrong:** `setVertexRoundMode('safe')` does nothing on a scaled sprite; the default `'safeAuto'` does nothing without `camera.roundPixels`; the Canvas renderer reads `camera.roundPixels`. Pixels shimmer in motion while looking fine at rest.
**How to avoid:** per-sprite `'full'` when the display scale is an integer greater than 1, `'safe'` at 1x; test a moving pixel sprite under both renderers in the demo scene; never switch the global `pixelArt` flag, which would also harden painted textures.

### Pitfall 8: Outline pass makes doubles, or mirrors wrongly
**What goes wrong:** an 8-neighbour dilation paints L corners; mirroring a selective outline moves the lit side to the wrong edge.
**How to avoid:** 4-neighbour dilation plus the pixel-perfect pass; mirror the composed cell then re-outline with a mirrored light; property test `outline(x)` yields zero PX-06 findings.

### Pitfall 9: Jitter from independent rounding
**What goes wrong:** each joint rounded in absolute coordinates flips a pixel at different frames, so limbs "shimmer".
**How to avoid:** root rounded once, joints rounded relative to the parent (Pattern 9); sample few frames with holds; AN-jitter check.

### Pitfall 10: Rules that cannot be enforced, and fixtures that cannot fail
**What goes wrong:** a rule says "measurable" with no check, or a bad fixture fails on a different rule than it is named for, so the conformance suite proves nothing.
**How to avoid:** the registry-driven coverage assertions of Pattern 10 (c) and (d); the bad fixture's expected-findings file is exact.

### Pitfall 11: Licences on palettes and rule sources contradict D-04/D-21
**What goes wrong:** the lint, applied literally, rejects every palette and rule source named in CONTEXT.
**How to avoid:** get the policy decision first (Open Questions 1 and 5); until then, ship only Diorama-authored built-in palettes and user-supplied imports, and mark every rule's source licence as provenance.

### Pitfall 12: Platform drift in the gate
**What goes wrong:** pixel sheets are portable, Chromium sheets are not; one manifest with one `platform` cannot say that, and a Mac contributor cannot regenerate any of it.
**How to avoid:** separate the pixel set (portable, verified on a macOS job) from Chromium sets (linux-x64); keep the `gh run download` loop for regeneration.

## Code Examples

### Indexed PNG writer (sketch on the existing codec)
```typescript
// apps/cli/png.ts addition. `chunk(type, data)` is the existing framing helper (length, type, data, CRC32); name to be confirmed.
export function encodeIndexedPng(width: number, height: number, indices: Uint8Array, plte: Uint8Array /* 3*N */): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 3; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;       // 8-bit, colour type 3, no interlace
  const raw = Buffer.alloc((width + 1) * height);                            // filter byte 0 (None) per row
  for (let y = 0; y < height; y++) Buffer.from(indices.buffer, indices.byteOffset + y * width, width).copy(raw, y * (width + 1) + 1);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('PLTE', Buffer.from(plte)),
    chunk('tRNS', Buffer.from([0])),                                         // index 0 transparent; later entries opaque
    chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
```
Source: PNG specification, chunk order and tRNS semantics for colour type 3 [CITED: w3.org/TR/png/ section 11.3.2.1 (tRNS) and 11.2.3 (PLTE), from training; re-confirm when implementing] [ASSUMED].

### Blob 47 reduction (verified count)
```typescript
const N = 1, NE = 2, E = 4, SE = 8, S = 16, SW = 32, W = 64, NW = 128;
export const reduceBlob = (m: number): number => {
  if (!(m & N && m & E)) m &= ~NE;
  if (!(m & E && m & S)) m &= ~SE;
  if (!(m & S && m & W)) m &= ~SW;
  if (!(m & W && m & N)) m &= ~NW;
  return m;
};
// new Set(Array.from({ length: 256 }, (_, m) => reduceBlob(m))).size === 47   (ran in node: 47, includes mask 0)
```
Source: corner counts only when both adjacent edges are set [CITED: boristhebrave.com/2013/07/14/tileset-roundup].

### Relative joint rounding for pixel characters
```typescript
// pose joints projected to floats once per frame; positions in integer space are built parent -> child
const rootX = Math.round(camera.project(pose.root).x), rootY = Math.round(camera.project(pose.root).y);
const at = new Map<string, { x: number; y: number }>([['root', { x: rootX, y: rootY }]]);
for (const bone of skeleton.bones) {                       // parents precede children in the skeleton
  const p = camera.project(pose.joints[bone.id]), q = camera.project(pose.joints[bone.parent]);
  const parent = at.get(bone.parent)!;
  at.set(bone.id, { x: parent.x + Math.round(p.x - q.x), y: parent.y + Math.round(p.y - q.y) });
}
```
Field names (`pose.root`, `bone.parent`, ...) are illustrative; confirm against `Pose` and `SkeletonSpec` when writing the plan [ASSUMED]. The pattern, not the names, is the finding.

### Cache entry check (two-level)
```typescript
// index/<A>.json: Array<{ reads: Record<string, string>, blob: string, lastUsed: number }>
const hit = entries.find(e => Object.entries(e.reads).every(([k, v]) => lockValue(lock, k) === v));
```
`lockValue('palette.skin.2')` and `lockValue('outline.mode')` resolve against the parsed lock; the pixel backend fills `reads` from its `palette.index(name)` calls and the lock fields its passes read.

### MiniSearch round trip
```typescript
import MiniSearch from 'minisearch';
export const rulesIndexOptions = { fields: ['id', 'title', 'statement', 'tags'], storeFields: ['id', 'tier', 'check', 'direction', 'sizeMin', 'sizeMax', 'outline', 'statement'] };
const built = new MiniSearch(rulesIndexOptions); built.addAll(rules);
const json = JSON.stringify(built);                                  // committed as rules/index.json
const loaded = MiniSearch.loadJSON(json, rulesIndexOptions);        // same options again
loaded.search('outline doubles', { prefix: true, fuzzy: 0.2, combineWith: 'AND', filter: r => (r.direction as string[]).includes('pixel') }).slice(0, 5);
```
Source: [CITED: lucaong.github.io/minisearch/classes/MiniSearch.MiniSearch.html].

### Phaser per-texture nearest and per-sprite rounding
```typescript
const tex = scene.textures.get(key);
tex.setFilter(Phaser.Textures.FilterMode.NEAREST);                   // per texture, nothing global
sprite.setVertexRoundMode(displayScale > 1 ? 'full' : 'safe');       // 'safe' skips scaled/rotated objects
```
Source: [VERIFIED: node_modules/phaser/src/textures/Texture.js:605; GameObject.js `setVertexRoundMode`].

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Pixel art via browser screenshots with `image-rendering: pixelated` | Typed-array indexed buffer, indexed PNG, no browser | This phase (success criterion 3) | Bit-exact, portable, cacheable, fast |
| Per-sheet freshness by mtime (`--changed`) | Content-addressed cache with read-sets | This phase | Correct across machines; shared by export, check, viewer |
| Theme colours as TS literals | Lock tokens in JSON, strict schema | This phase | Recolor re-renders only readers; agents get did-you-mean on bad tokens |
| Rotating sprites for animation | Pre-drawn angle variants, integer translation (D-15) | This phase | No rotation artifacts; more drawing |
| Global `pixelArt: true` game flag | Per-texture `setFilter` and per-sprite `setVertexRoundMode` (Phaser 4) | Phaser 4 | Pixel and painted sheets coexist (D-31) |
| Hash on one platform | Platform-independent pixel set plus a platform-specific Chromium set | This phase | Mac and CI can both prove pixel exactness |

**Deprecated/outdated:** `redblobgames.com/articles/autotile/` as a source (disclaims authorship); Noct's `fromShape` (needs `document`) and 8-neighbour `addOutline` default; `createRng` default to `Date.now` (already refused in Diorama).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Playwright `screenshot()` without `path` returns the same bytes it would write | Pattern 1 | The Chromium wrapper changes hashes; caught by the gate in the PR that does it |
| A2 | V8 transcendental functions are platform-independent (own fdlibm-derived code) | Pattern 2 | Pose solve could differ on macOS vs linux; the macOS portability job proves it |
| A3 | `deflateSync` bytes are identical across platforms | Pattern 3 | Only matters if byte identity of files is promised; decoded identity is the gate contract |
| A4 | Outline "pixel-perfect" thresholds, orphan and protrusion thresholds, ΔE_OK 0.02, hue step 25 degrees, chroma 0.02 | Patterns 2, 4, 7 | Wrong calibration causes false positives or misses; calibrate on good/bad fixtures |
| A5 | Cache cap about 512 MB | Pattern 1 | Disk use; configurable |
| A6 | `execArgv: ['--import','tsx']` works in a Worker on Node 26 | Pitfall 6 | Pixel backend needs another module loading strategy |
| A7 | `Path.toPoints()` flattens curves | Pattern 2 | Vector silhouettes need their own flattening |
| A8 | macOS runner label and Node 26 availability on GitHub Actions | Pattern 5 | Portability job needs a different setup |
| A9 | PNG tRNS/PLTE semantics quoted from memory | Code Examples | Wrong chunk layout; the round-trip test catches it |
| A10 | Authoring-effort estimate for character templates (hundreds of matrices) | Pattern 9 | Wave sizing |
| A11 | Vite module graph gives an exact closure | Pattern 1 | Cross-check unavailable; the regex plus conservative fallback still works |
| A12 | `tests/viewer` has a key-parity check for `en.ts`/`pt-BR.ts` | Pattern 12 | Add one |
| A13 | OpenGameArt Wang/blob tilesets and other autotile mirrors (could not fetch, 403) | Pattern 8 | None for implementation; sources only |
| A14 | The authors of public pixel palettes permit redistribution | Pattern 4 | Legal exposure; see Open Question 1 |

## Open Questions (RESOLVED)

All twelve questions were answered after research and recorded in 02-CONTEXT.md under "Resolved after research" (D-35 to D-45). Each question names its decision below.

1. **Palette licences (decision needed).** Lospec palette pages for PICO-8, DawnBringer 32, Endesga 32, Sweetie 16 name authors and state no licence, so D-04's "refuse unknown" refuses its own examples. What we know: Lospec only requires marking non-original palettes; a forum post (not official) says palettes are unlicensed. Unclear: the authors' own statements (Lexaloffle FAQ, DawnBringer's Pixeljoint post, ENDESGA's site not yet checked). Recommendation: ship only Diorama-authored palettes plus user-supplied import in Phase 2, record `source` on imports, and let the maintainer decide on adding third-party palettes after checking the authors' pages. **RESOLVED: D-35 in 02-CONTEXT.md.**
2. **Rule-source licences.** The sources D-21 names are all-rights-reserved or notice-less. Recommendation: two schema concepts (source licence = provenance; stored content licence = denylist), approved by the maintainer per D-21. **RESOLVED: D-36 in 02-CONTEXT.md.**
3. **LOCK-03 semantics: read-set versus whole-lock hash.** Recommended: two-level cache with a read-set; exact for pixel, coarse for Chromium sheets. Needed from the user: is `atlas.lockHash` `hash(version + reads)` (stable under unrelated edits, recommended) or the whole lock hash (any edit changes every atlas, so every sheet's atlas hash in the manifest moves on every token edit)? **RESOLVED: D-38 in 02-CONTEXT.md.**
4. **Atlas-less sheets.** Always write an atlas for pixel sheets (recommended, folds into D-30), or only cache-index the lock hash? **RESOLVED: D-39 in 02-CONTEXT.md.**
5. **`renderSheet` scope.** Does it wrap `exportGroupSheet` (`--grid`/`--compact`) and `--mockup`, or are those explicit exclusions in Phase 2? Recommended: wrap group sheets as a second Chromium method; mockup is an option. **RESOLVED: D-40 in 02-CONTEXT.md.**
6. **`--trim` on pixel sheets.** Exclude (recommended) or index-preserving trim? **RESOLVED: D-40 in 02-CONTEXT.md.**
7. **Byte identity of pixel PNG files.** Is "bit-identical" the decoded pixels plus atlas (the gate's definition, recommended) or the file bytes? If the latter, add a byte-compare step to the macOS job and expect to hand-write deflate blocks if it fails. **RESOLVED: D-41 in 02-CONTEXT.md.**
8. **Viewer `pixelated` for painted sheets.** Today it applies to every sheet; D-28 wants it for pixel only. Painted thumbnails would become smooth: confirm. **RESOLVED: D-37 in 02-CONTEXT.md.**
9. **Per-project `.diorama/` and 01-13's write allowlist.** Amend 01-13 to allow `projects/<id>/.diorama/cache/`, or let only the CLI job write it? **RESOLVED: D-45 in 02-CONTEXT.md.**
10. **Manifest structure.** Per-set optional `platform` in the existing manifest (version bump) or a separate pixel manifest file? Either way the macOS job needs `--set pixel` support. **RESOLVED: D-42 in 02-CONTEXT.md.**
11. **Token naming in the migration.** Keep legacy token names (recommended, zero code churn) or normalize to dotted names at migration time? **RESOLVED: D-43 in 02-CONTEXT.md.**
12. **Phase 1 dependency.** PR 8's server route needs 01-13; 01-14 (rasterizer decision) says whether `@napi-rs/canvas` stays a Phase 3 matter. Both are unshipped in this worktree. **RESOLVED: D-45 in 02-CONTEXT.md.**

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | Everything (`engines: ">=26.0.0"`) | yes | v26.13.1 | none (Node 26 only) |
| npm | Install, scripts | yes | 11.20.0 | - |
| Playwright Chromium | Painted/volume backend, gate, phaser demo | yes locally (cached chromium builds 1181, 1243, 1248, 1255) | playwright 1.63.0 pinned | not needed for pixel backend (success criterion 3) |
| gh CLI | Download the corrected manifest (`gh run download`) | yes | 2.100.0 | - |
| git | Worktrees | yes | 2.50.1 | - |
| CPU | Pixel and test runs | 8 cores locally; target CI 2 vCPU, 12 GB, no GPU | - | keep per-batch worker count at 1 to 2 |
| macOS runner in CI | Pixel portability job | unknown | - | run `manifest check --set pixel` locally on a Mac as an interim proof |
| `minisearch` | `rules search` | not installed yet | 7.2.0 on registry | none needed |
| Plan 01-13 (workspace, ids) | Preview route, cache location | not shipped (PLAN only) | - | build against its API names, gate PR 8 |
| Plan 01-14 (rasterizer decision) | Phase 3 only | not shipped | - | Phase 2 does not depend on it |

[VERIFIED: node --version, npm --version, gh --version, ls ~/Library/Caches/ms-playwright, package.json engines, this session]

**Missing with no fallback:** none for Phase 2 code. **Missing with fallback:** macOS CI job, 01-13.

## Validation Architecture

> `workflow.nyquist_validation` was not read as `false`; treat as enabled.

### Test Framework

| Property | Value |
|----------|-------|
| Framework | The repository's own runner `tests/run.ts` over plain `tsx` scripts named `*.test.ts` (no jest/vitest), suites `engine, docs, runtime, server, viewer, phaser, cli` [VERIFIED: tests/run.ts:10-24] |
| Config file | none; `tests/run.ts` is the config. A new folder is **not** auto-discovered: add tests under an existing suite folder |
| Quick run command | `npx tsx tests/engine/<file>.test.ts` (one file) or `npm run test:engine` |
| Full suite command | `npm test`, plus `npx tsc --noEmit -p .` and `npx tsc --noEmit -p apps/viewer` |
| Image gate | `npm run manifest -- check` against `tests/gate/exports-manifest.json` (CI regenerates; Mac cannot) |

### Phase Requirements to Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| REND-01 | export, check, inspect, viewer call one `renderSheet`; Chromium backend output bytes equal today's | integration + gate | `npx tsx tests/cli/render-sheet.test.ts`; gate | Wave 0 |
| REND-02 | key covers closure content, engine hash, options; unrelated edit hits; each input kind edit misses; eviction | unit | `npx tsx tests/cli/render-cache.test.ts` | Wave 0 |
| LOCK-01 | lock schema accepts presets, rejects each bad shape with `{code,path,hint}` | unit | `npx tsx tests/engine/lock-schema.test.ts` | Wave 0 |
| LOCK-02 | unknown token rejected with did-you-mean; migrated sample/fixtures export with unchanged `pixels` hashes | unit + gate | `npx tsx tests/engine/palette-tokens.test.ts`; gate | Wave 0 |
| LOCK-03 | token edit re-renders exactly readers (pixel), atlas `lockHash` follows decision | integration | `npx tsx tests/cli/lock-rerender.test.ts` | Wave 0 |
| PIX-01 | buffer primitives exact against golden matrices; draw twice equals once; no float accepted | unit | `npx tsx tests/engine/pixel-buffer.test.ts` | Wave 0 |
| PIX-02 | palette snap, only integer ops, gradient API absent | unit | `npx tsx tests/engine/pixel-api.test.ts` | Wave 0 |
| PIX-03 | indexed PNG round trip; decode expands to RGBA; hash equals RGBA path; nearest/atlas fields | unit + gate | `npx tsx tests/engine/png-indexed.test.ts` | Wave 0 |
| PIX-04 | 4-facing character, idle+walk: jitter, angle distance, loop closure | integration | `npx tsx tests/cli/pixel-character.test.ts` | Wave 0 |
| CHK-01 | finding schema; every check emits valid findings | unit | `npx tsx tests/engine/findings.test.ts` | Wave 0 |
| CHK-02 | each A1 check: good fixture clean, bad fixture exact | integration | `npx tsx tests/cli/direction/conformance.test.ts` | Wave 0 |
| CHK-08 | review images deterministic and byte-stable | unit | `npx tsx tests/engine/review-images.test.ts` | Wave 0 |
| RULE-01/04 | rule schema + lint (licence, hidden chars, assistant text) | unit | `npx tsx tests/docs/rules.test.ts` | Wave 0 |
| RULE-03 | `rules search` returns at most 5, scoped, deterministic order; index current | unit | `npx tsx tests/cli/rules-search.test.ts` | Wave 0 |
| RULE-05 | every measurable rule has a check, every check cites a rule | unit | same file as RULE-04 | Wave 0 |
| ARCH-04 | registry and conformance suite | integration | `npx tsx tests/cli/direction/conformance.test.ts` | Wave 0 |
| ARCH-08 | diff-map pages exist per module; no duplicate `RenderBackend`/`BAYER_4X4` definitions | unit | `npx tsx tests/engine/no-duplicates.test.ts` | Wave 0 |
| Blob/Wang | `reduceBlob` yields 47; composer output for all 47 masks; coverage/shared-edge checks | unit | `npx tsx tests/engine/autotile.test.ts` | Wave 0 |
| Phaser | nearest filter per texture, rounding per sprite, painted stays smooth, both renderers | phaser | `npm run test:phaser` | extend existing demo |
| Boundary | `pixel` layer imports only core; rig may import pixel | unit | `npx tsx tests/engine/boundary.test.ts` | update existing |
| Contract | schema and runtime atlas types in sync after new fields | unit | `npx tsx tests/runtime/contract.test.ts` | update existing |
| Viewer | strings in both locales; nearest only for pixel sheets | viewer | `npm run test:viewer` | update existing |
| Docs | new commands and scripts documented; snippets compile; sample not named | docs | `npm run test:docs` | update existing |

### Sampling Rate
- **Per task commit:** the one test file of the task, `npx tsc --noEmit -p .`
- **Per wave merge:** `npm test`, both type checks, image gate (CI), `npm run docs:api` when public API changed
- **Phase gate:** full suite green, gate green on linux-x64, pixel set green on macOS (if the job exists), before `/gsd-verify-work`

### Wave 0 Gaps
- [ ] `tests/fixtures/pixel/` good fixtures project (prop, tile set, ramp, blob set, 4-facing character) and `tests/fixtures/pixel-bad/` with `expected-findings.json`
- [ ] The test files named in the table (all new)
- [ ] CI: gate steps and `--set pixel`, plus macOS job with `needs` wiring into `Types and tests`
- [ ] `tests/engine/boundary.test.ts` layer table and self-test rows for `pixel`
- [ ] `tests/run.ts`: nothing to change if tests live in existing suites

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (local tool; the existing guard token is reused) | existing Host/Origin/token cookie in `apps/server/src/guard.ts` |
| V3 Session Management | no new | existing guard cookie |
| V4 Access Control | yes | preview route resolves `projectId`/`assetId` through the 01-13 workspace; no raw paths; cache folder inside the write allowlist |
| V5 Input Validation | yes | strict zod schemas for lock, rule, finding, render request, palette files (`.hex`, `.gpl`, PNG swatches: size, count, dimension caps); `Number.isInteger` on all pixel API inputs |
| V6 Cryptography | limited | sha256 from `node:crypto` for cache and hashes only; no custom crypto |
| V12 Files and resources | yes | PNG decoder caps width/height/pixel count, rejects interlaced and 16-bit, validates chunk CRC and lengths; palette import capped at 256 colours and 1 MB |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Path traversal through project/asset ids on the preview route | Tampering, Information disclosure | ids only (`assetId`), workspace sandbox of 01-13, `workspace.outside|bad-id|bad-path` codes |
| Cache poisoning (a sheet or tool writes a blob under another key) | Tampering | content addressing: blob name = hash of bytes, verified on read; index entries validated by schema; cache dir never served by path |
| Malicious or oversized PNG/palette input (decompression bomb, huge dimensions) | Denial of service | dimension and size caps before `inflateSync` (`maxOutputLength`), reject unknown critical chunks |
| Prompt injection through rule files or palette names (agents read them) | Spoofing, Tampering | RULE-04 lint: reject hidden and bidi characters and assistant-style text; rules approved by the maintainer; `rules show` prints data, never executes |
| Pixel backend runs project TypeScript | Elevation | same trust as `npm run export` today (user's own project code); worker has no network use; documented that exporting executes project code |
| MIME sniffing / content type on served sheets | Information disclosure | `Content-Type: image/png`, `X-Content-Type-Options: nosniff` |
| Cross-origin reads of the preview route | Information disclosure | guard (Host/Origin check, token cookie) applies to every `/__api/` route; no CORS headers added |
| Secrets in rule/lock files | Information disclosure | repository rule: no secrets; lint rejects URLs with credentials |

## Sources

### Primary (HIGH confidence)
- Repository files read this session: `apps/cli/{export,png,sheet-hash,sources,layout,lint,cli,runner.html}`, `scripts/{manifest.ts,spike-rasterizer/backends.ts,generate-api-docs.ts}`, `packages/schema/src/*`, `packages/runtime/src/{read.ts,contract/*}`, `packages/{core,volume,rig}/src/*`, `packages/phaser/src/{loader,character}.ts`, `tests/run.ts`, `tests/engine/boundary.test.ts`, `tests/gate/exports-manifest.json`, `.github/workflows/ci.yml`, `docs/ARCHITECTURE.md`, `AGENTS.md`, Phase 1 plans and summaries.
- `node_modules/phaser/src/textures/Texture.js`, `textures/const.js`, `gameobjects/GameObject.js` (Phaser 4.2.1).
- npm registry via `npm view` and `gsd-tools package-legitimacy check` (minisearch, zod).
- Node ran the blob reduction (47 distinct masks).

### Secondary (MEDIUM confidence, official or primary pages fetched)
- https://bottosson.github.io/posts/oklab/ (OKLab constants, public domain/MIT)
- https://www.boristhebrave.com/2013/07/14/tileset-roundup (blob 47, corner rule)
- https://lucaong.github.io/minisearch/ (API: loadJSON, search options)
- https://lospec.com/palette-list/{pico-8,dawnbringer-32,endesga-32,sweetie-16}, https://lospec.com/palettes/submit, https://lospec.com/terms-and-conditions (authors named, no licence)
- https://www.derekyu.com/makegames/pixelart.html, /pixelart2.html (copyright notice; content of rules)
- https://lospec.com/pixel-art-tutorials/pixel-art-outlines-by-skeddles; https://www.slynyrd.com/blog/2018/1/10/pixelblog-1-color-palettes
- `.planning/research/{STACK,FEATURES,PITFALLS,SUMMARY}.md` (project research)

### Tertiary (LOW confidence)
- https://www.redblobgames.com/articles/autotile/ (page disclaims authorship; not to be cited)
- OpenGameArt Wang blob pages (403, not read)
- Training knowledge for PNG spec, V8 math, GitHub runner labels (tagged [ASSUMED])

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, almost nothing new and the one dependency is checked
- `renderSheet`/cache/gate seams: HIGH, read from code; the shape of the pipeline split is a design, MEDIUM
- Pixel buffer, indexed PNG, tiles: HIGH on method, MEDIUM on thresholds (A4)
- Rules/licences: MEDIUM, with two open policy questions
- PIX-04: MEDIUM, no prior research or prior art in the repo; first plan is a spike
- Pitfalls: HIGH for those tied to read code, MEDIUM otherwise

**Research date:** 2026-12-10
**Valid until:** 30 days for repo-derived facts, but re-read `export.ts`, `sources.ts`, `png.ts`, `sheet-hash.ts` and the workspace API after Phase 1 plans 01-13 and 01-14 land, since this research was written against partly shipped Phase 1.

## Suggested PR-to-requirement mapping (for the planner)

| D-33 PR | Requirements | Gate effect |
|---------|--------------|-------------|
| 1 shared base + diff map | ARCH-08 | none |
| 2 `renderSheet` + cache + Chromium backend | REND-01, REND-02 | zero change, proven by gate |
| 3a lock schema + presets + migration | LOCK-01, LOCK-02 | zero change |
| 3b atlas fields + contract bump + `blob` connect value | LOCK-03 (partly), PIX-03 (atlas), D-30 | atlas-only, `--expect atlas-only` |
| 4 pixel package + indexed PNG + decode + first prop/tile + fixtures in gate | PIX-01, PIX-02, PIX-03, ARCH-04 (registry skeleton) | new sheets added by manifest commit |
| 5 rules KB + search + findings + A1 checks | RULE-01, 03, 04, 05, CHK-01, CHK-02, CHK-08 | bad-fixture sheets added |
| 6 tiles + animation | D-12, D-14, TL/AN checks | new sheets |
| 7 pixel characters | PIX-04 | new sheets |
| 8 viewer + runtime/Phaser | D-28, D-29, D-31 | none (demo and viewer tests) |

