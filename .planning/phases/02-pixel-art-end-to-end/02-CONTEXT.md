# Phase 2: Pixel Art End to End - Context

**Gathered:** 2026-12-10
**Status:** Ready for planning

<domain>
## Phase Boundary

Phase 2 is the first user-visible quality slice. An agent makes a pixel-art asset set under a locked project style, looks up the cited rules that apply, and gets located findings from exact checks. It delivers:
- a machine-readable style lock for every project (pixel presets, public palettes, the user's own palette), with the existing projects, the sample included, migrated from their theme tokens with zero image change;
- one `renderSheet` entry point with a content-addressed cache, used by export, checks, inspect and the viewer; the existing Chromium export wrapped as a backend with zero image change;
- the pixel direction as the first `ArtDirection` plugin: a typed-array indexed buffer that renders with no browser, indexed PNG with binary alpha, nearest filtering end to end (viewer, runtime, Phaser);
- pixel props, tiles (blob 47 and Wang 16 autotile), animated props and effects, and animated characters built from pixel parts on the generic rig;
- a cited rules knowledge base for what this phase uses, `rules search`, the findings schema, the exact (A1) checks and the judgment (J) review images;
- the NoctAssetForge pixel port under a committed per-module diff map.

Requirements: ARCH-04, ARCH-08, REND-01, REND-02, LOCK-01, LOCK-02, LOCK-03, RULE-01, RULE-03, RULE-04, RULE-05, PIX-01, PIX-02, PIX-03, PIX-04, CHK-01, CHK-02, CHK-08.

Not in this phase: heuristic (A2) checks and their calibration, set-level checks, the slop report, painted and 2.5D quality, the brush port, the full knowledge base (all Phase 3); the operation registry, daemon and MCP (Phase 4); findings inside the viewer and the viewer flow (Phase 5).

</domain>

<decisions>
## Implementation Decisions

### Carried forward from Phase 1 (not re-asked)
- Phase 2 changes no existing image. New pixel fixture sheets are added to the gate by committing the corrected manifest (D-09 of Phase 1); an atlas-only change follows D-30 below.
- Strict schemas with `{ code, path, hint }` (Phase 1 D-19) cover the style lock, rule files, findings and the input and output of every new command. Reuse `@diorama/schema` (`validate`, `parseJson`, the issue codes) from plan 01-10; do not add a second validator.
- `RenderBackend` is chosen per direction (Phase 1 D-24). Today the interface exists only inside the spike harness `scripts/spike-rasterizer/`; Phase 2 creates the real one in the render pipeline. There must be one `RenderBackend` after Phase 2 (ARCH-08 spirit: no module twice); the spike harness may import it or stay as a frozen spike.
- The pixel package is created in this phase (Phase 1 D-13). Packages are private and export `.ts` source (Phase 1 D-16). Node 26 only.
- Determinism: `createRng` with a seed, no clock, no `Math.random` (Phase 1 D-18). Pixel decisions (outline, threshold, dither, palette snap) happen in integer or typed-array space.
- New commands are small modules with schema-validated input and output so Phase 4 registers them as operations without a rewrite (ROADMAP cross-phase note).

### Style lock
- **D-01:** The source of truth for a project's style is a JSON file, `style.lock.json`, at the project root, validated by a strict schema in `@diorama/schema`. JSON over YAML: the Phase 1 schemas already read JSON, its hash uses the same canonical JSON as the manifest (Phase 1 D-10), and no YAML parser dependency is added. Comments are not needed: every override carries a `reason` field. The project's `theme.ts` no longer defines colors; it reads typed tokens from the lock (a command generates the typed accessor file, or the tokens are imported with types; the planner chooses). Name things `style lock` / `style-lock` in code: `apps/cli/lock.ts` already means the process lock of `npm run example`. — **Reversibility:** costly — every project's theme, the presets, the generated token file and the docs move together; going back means regenerating TS themes for every project.
- **D-02:** The lock holds: direction (`pixel` | `painted` | `volume`), palette with named tokens grouped into ramps, pixel size and export scale hint, outline rule, light (8-way direction or vector), camera, scale (character height), highlight tokens (D-27), facings default (D-17), recorded overrides (D-05), a `version`, and the source and licence of a public palette when one is used.
- **D-03:** LOCK-02 means "origin in tokens": every color an asset draws starts from a lock token. Deriving from a token (`lerpColor`, `alpha()`, light shading in painted and volume) stays allowed. In pixel mode every final pixel must also be a palette member (PIX-02, PX-01). The sample and the fixtures migrate from their theme tokens to a lock with zero image change.
- **D-04:** Pixel presets combine two axes: a few neutral size presets defined by measure, never by genre (character about 16, 32 or 48 px tall, 16 or 32 colors, default outline and light), and a palette choice: a built-in ramped palette, a licence-checked public palette (for example from Lospec, such as PICO-8, DawnBringer 32 or Endesga 32, each stored with author, URL and licence, refused if the licence is NC, ND or unknown), or the user's own palette. No built-in "Diorama look".
- **D-05:** A user's own palette is imported from `.hex`, `.gpl` (GIMP/Lospec) or a PNG of swatches. The import proposes ramps (group by hue, order by OKLab lightness), writes them into the lock and reports what does not close: a non-monotonic ramp (CL-02) or near-duplicate colors (CL-04). The user or the agent confirms or edits; nothing is invented silently.
- **D-06:** An asset can leave the lock only through a per-asset override recorded in the lock: asset id or glob, the field, the value, and a mandatory `reason`. Checks accept a declared deviation and list it in their report; an undeclared deviation fails.
- **D-07:** Assets reference tokens by stable names (for example `skin.2`). Changing a token's value recolors every asset that uses it and re-renders exactly those sheets (LOCK-03). Removing or renaming a token still in use fails `check` with the places that use it. The lock has a `version` and a migrate command; there is no automatic re-snap to the nearest color.

### How the agent draws pixel art
- **D-08:** Pixel sheets export at native 1x (one logical pixel is one image pixel). The atlas declares `filter: nearest`, a suggested integer display scale and padding; runtime and Phaser scale by integers. An optional integer `--scale N` at export serves engines that want pre-scaled art. PX-04 checks that no fractional or mixed pixel size appears.
- **D-09:** Three authoring paths draw into the same indexed buffer, all with no browser: (1) integer primitives (pixel, Bresenham line, rectangle, ellipse, flood fill, mirror); (2) ASCII matrices with a token legend (as NoctAssetForge's `PixelCanvas` does); (3) vector silhouettes (paths, shapes) rasterized by a pure-TS scanline with a threshold and no antialiasing. Generation forbids gradients, allows only integer transforms and pivots, and snaps every color to the palette (PIX-02).
- **D-10:** The outline is a deterministic finishing pass driven by the lock's outline rule: none, single color, or selective (lighter on the lit side, darker in shadow, OL-02). The pass produces 1 px lines with no doubles (PX-06). An asset may switch the pass off and draw its outline by hand, recorded as an override (D-06).
- **D-11:** Shading helpers read the lock's light and pick a ramp step per face or region from its approximate normal against the light, never from distance to the edge (the pillow-shading cause). The agent can still shade by hand with ramp tokens. The pillow-shading detector (PX-09, A2) is Phase 3.
- **D-12:** Tiles: a tileset declares a template, blob 47 or Wang 16 edges. The engine builds the sheet and writes the mask-to-tile map in the atlas. The blob 47 set is composed from a few drawn quadrants so the agent does not draw 47 tiles. TL-01 (wrap), TL-03 (coverage) and TL-04 (shared edges) check it.
- **D-13:** Dithering exists only as a named, bounded op: ordered Bayer or a pattern, between two adjacent tokens of one ramp, inside a declared region. No random noise as detail. Overuse detection (PX-11, A2) is Phase 3.
- **D-14:** Props and effects animate frame by frame with the existing clock and clip model (`t = frame / frames`, states, clips, events), integer transforms only. Animation must be verified, not assumed. Exact checks (A1): a loop closes exactly (its last frame leads into frame 0 with no jump), a transition's first and last frames equal its still states pixel for pixel, every frame passes the palette and alpha checks, and no frame shows a 1 px jitter its pivot does not explain. Judgment review images (J): a 1x filmstrip and an onion skin.

### Pixel characters on the rig (PIX-04)
- **D-15:** The generic rig computes the pose as it does today. Each part (head, torso, arm, leg, item) has sprites drawn for a few bone angles. The engine picks the sprite of the nearest drawn angle and only translates it to the joint, rounded to an integer. Pixels are never rotated (no RotSprite, no render-then-pixelate). The outline pass runs after compositing. — **Reversibility:** costly — templates, gear parts and checks are all drawn per angle; a rotation-based approach would redo them.
- **D-16:** Each part declares its angle step: 45° by default, 22.5° for long weapons where a wrong angle shows. The templates come covered. A check warns when a clip needs an angle too far from the nearest drawn one.
- **D-17:** Facings are configurable: 4 by default (S, N, E, W, with W mirroring E when the asset allows), 8 optional. The default lives in the lock; an asset may override.
- **D-18:** The pixel direction ships neutral mannequin part templates for each size preset (16, 32, 48 px) and each facing, all in tokens. The agent starts from them: swaps tokens, edits by ASCII or primitives, adds clothes and items on sockets.
- **D-19:** Clips reuse the generic rig clips (idle, walk, attack, hit, death and the rest) with a pixel sampling: few frames (a walk in 4 to 8), per-frame durations, held key poses, instead of interpolating at a high frame rate. This avoids 1 px jitter between frames.
- **D-20:** Gear and outfits keep the existing data model (`defineGearAsset`, catalogs, slots, sockets per frame). A pixel piece provides per-angle sprites for the part it covers; layer order comes from the rig. No parallel gear system.

### Rules and checks
- **D-21:** The knowledge base gets only what Phase 2 uses: about 25 to 35 rules covering pixel (PX), color ramps (CL), outlines (OL), tiles (TL), pixel animation, and the judgment (J) rules behind the review images. Each rule is restated in Diorama's own words with a primary source actually read (author, URL, access date, source licence). Rule-content pull requests list their sources, and the maintainer approves them before merge. Full coverage (painted, 2.5D, UI) is Phase 3 (RULE-02).
- **D-22:** When a pixel sheet fails an exact (A1) check, export still writes the sheet, so the error can be seen, and prints the findings. `npm run check` and CI fail while an A1 finding is open or an override has no reason.
- **D-23:** `rules search` returns at most 5 short rules, filtered by the project's direction and style lock (size, outline, palette). Each result carries its id, one-sentence statement, tier (A1, A2 or J), the check that enforces it and its citation. `rules show <id>` prints the full "why". Output in text and `--json` (Phase 4 reuses the JSON for MCP). The search index (MiniSearch) is prebuilt as one static artifact.
- **D-24:** Findings share one schema (CHK-01): rule id, sheet, cell or frame, x/y, measured value, threshold, tier, fix hint. The CLI uses it now; the viewer (Phase 5) and MCP (Phase 4) consume it later.
- **D-25:** Fixtures: in `tests/fixtures/`, each A1 check gets good fixtures (outlined sprite, tile, ramp, autotile set, a 4-facing character with one clip) that must pass, and labelled bad fixtures, one per rule, that must fail exactly on that rule. All are exported and gated in CI. This is the pixel direction's `ArtDirection` conformance suite. No new sample project.
- **D-26:** Judgment rules return review images instead of pass/fail: gray, silhouette, flipped, 1x and side by side, plus the animation filmstrip and onion skin (D-14).
- **D-27:** Orphan pixels (PX-05): the lock marks some tokens as highlight tokens (an eye glint, a spark). A single isolated pixel passes only in a highlight token; anywhere else it fails with its position. No heuristic.

### Viewer
- **D-28:** The viewer changes only in three ways. New project gains a direction picker (pixel, painted, 2.5D) and a preset or palette picker, including importing the user's own palette. Pixel sheets display with nearest filtering and integer zoom. Every new string goes through `t()` in `en.ts` and `pt-BR.ts`. Nothing else; findings in the viewer are Phase 5.
- **D-29:** Viewer images come from `renderSheet` through the local server and the cache, so what the viewer shows is exactly what export writes and checks read (REND-01). The live in-browser preview stays as a quick-edit mode, marked non-canonical.

### Atlas and the gate
- **D-30:** Adding atlas fields (`lockHash`, `filter`, suggested scale, padding) changes every sheet's manifest hash even though no pixel changes (the manifest hashes decoded RGBA plus normalized atlas JSON, Phase 1 D-10). This ships as one declared atlas-only change in its own pull request: the manifest tool reports the RGBA hash and the atlas hash separately, the pull request proves every RGBA hash is identical and only atlases changed, and the runtime contract version is bumped with `@diorama/runtime` and `@diorama/phaser` updated in the same pull request. "No image changes" stays true. — **Reversibility:** costly — the atlas contract is consumed by games through runtime and Phaser; undoing it needs another contract bump.

### Pixel in the game
- **D-31:** `@diorama/runtime` and `@diorama/phaser` apply pixel settings from the atlas by themselves: the Phaser loader sets nearest filtering on that texture and `roundPixels` on sprites of that sheet; the runtime exposes the same fields to any engine. Nothing is global: a painted sheet in the same game stays smooth. The Phaser test bench (`packages/phaser/demo/`) gains a pixel scene (prop, tile, character).

### Render cache
- **D-32:** One cache per project in `<project>/.diorama/cache/`, ignored by git, content-addressed by source content, style lock, direction, engine version, backend id and options, never a timestamp. Export, check, inspect and the viewer share it. A size cap with eviction of the least recently used entries, and a `cache clear` command.

### Order of pull requests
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

### NoctAssetForge port (ARCH-08)
- **D-34:** Diorama is the base by default, because the gate and the images depend on it. From NoctAssetForge (`~/Dev/noct-asset-forge-v2`, MIT, owned by the user) comes what is missing (`core/pixel.ts`, rewritten on typed arrays; its `fromShape` needs `document` and is replaced by the pure-TS scanline of D-09) and what is provably better, each case recorded in the diff map with a reason. In this phase the diff map covers the shared base (`asset`, `random`, `color`, `noise`, `packer`, `ui`, `theme`) and pixel; the brush engine waits for Phase 3. The duplicate is deleted in the same pull request that adds the replacement; no `legacy` or `compat` folder.

### Resolved after research (2026-12-10)
The research (`02-RESEARCH.md` §Open Questions) raised twelve questions. The user answered the first three; Claude resolved the rest with the research's recommendation.
- **D-35:** Public palettes (user decision). Before a third-party palette ships as a built-in preset, the executor checks the author's own page. A palette ships only with an explicit permitted licence (for example CC0, or CC-BY with attribution recorded in the lock). The Lospec pages for PICO-8, DawnBringer 32, Endesga 32 and Sweetie 16 name authors but state no licence. A palette with no stated licence is not embedded; the user may still import it themselves (`.hex`, `.gpl`), and its `source` is recorded. The base presets use palettes authored by Diorama. This refines D-04.
- **D-36:** Rule-source licences (user decision). The rule schema has two concepts: `source.licence`, the provenance licence of the cited source (which may be "all rights reserved"), and the content licence of the text and any reference image stored in the repository (always Diorama's own words, MIT). The RULE-04 lint denies NC, ND and unknown licences on stored content and stored reference images only. A citation without copying stays allowed.
- **D-37:** Viewer filtering (user decision). The viewer takes its filter from the atlas `filter`: pixel sheets display with nearest filtering and integer zoom; painted and 2.5D sheets display smooth. Today's `pixelated` class on every sheet goes away. No exported image changes.
- **D-38:** `atlas.lockHash` hashes the lock's `version` plus the read-set (the tokens and fields the sheet actually read), not the whole lock. An unrelated token edit leaves the sheet, its atlas and its manifest entry unchanged. The cache is two-level and stores the read-set. LOCK-03 is exact for pixel sheets. For Chromium sheets it is coarse: they re-render when any token their theme reads changes.
- **D-39:** Pixel sheets always write an atlas, even a single image. This is part of the D-30 change.
- **D-40:** `renderSheet` wraps single-asset sheets and the group sheets (`--grid`/`--compact`) as a second Chromium method. `--mockup` is an option of it. Chromium's `--trim` does not apply to pixel sheets; the packer trims them in buffer space with index-preserving trim, or not at all (planner's choice).
- **D-41:** "Bit-identical on macOS and linux-x64" means the gate's definition: decoded RGBA plus normalized atlas JSON. Byte identity of the PNG file is asserted by a unit test of the encoder, not by the gate.
- **D-42:** The manifest gains an optional per-set `platform` field (version bump). The pixel set is checked on both linux-x64 and macOS. The macOS job runs `manifest check --set pixel` and is wired into the `Types and tests` aggregate.
- **D-43:** The migration keeps the legacy token names of each theme (for example `robeLit`), with zero code churn. New pixel presets use dotted ramp names (for example `skin.2`).
- **D-44:** Layering is `core ← pixel ← rig` (the pixel package sits below the rig, so the rig composes pixel parts). The boundary test, `docs/ARCHITECTURE.md` and the API docs list are updated in the pull request that creates the package. Layout rule 1, which today rejects unknown files at a project root, learns `style.lock.json` and `.diorama/`.
- **D-45:** Phase 1 dependency. The `renderSheet` preview route (viewer) needs the Phase 1 sandboxed workspace (01-13). That plan is gated on Phase 1 being complete, and the workspace write allowlist must cover `<project>/.diorama/cache/`. This is recorded in ORCHESTRATOR-NOTES.md for Phase 1.

### Claude's Discretion
- The exact `ArtDirection` interface shape (style-lock fields, templates, checks, rule tags, finishing passes), as long as pixel passes a conformance suite that painted and volume can join in Phase 3.
- The cache key encoding, size cap value and eviction details within D-32.
- The indexed PNG encoder (own code on `apps/cli/png.ts` or a pinned dependency), as long as it is deterministic and writes palette plus tRNS.
- The diff-map method and format (one page per module: same, diverged, missing; keep Diorama, take Noct, or merge).
- How `theme.ts` reads the lock (generated typed file or typed JSON import), within D-01.
- Where the knowledge base lives (for example `rules/` at the repository root) and its file format (Markdown with frontmatter or JSON), as long as the strict schema (RULE-01) and the lint (RULE-04) hold.
- The exact list of the 25 to 35 rules, chosen from the research catalogue (PX, CL, OL, TL) plus pixel animation rules.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Planning
- `.planning/ROADMAP.md` §Phase 2 and §Cross-Phase Notes: goal, the five success criteria, render backend note, export proof per phase
- `.planning/REQUIREMENTS.md`: ARCH-04, ARCH-08, REND-01, REND-02, LOCK-01..03, RULE-01, RULE-03..05, PIX-01..04, CHK-01, CHK-02, CHK-08 (and FND-05, FND-06, whose reach grows here)
- `.planning/PROJECT.md` §Constraints, §Key Decisions: determinism, 2 vCPU target, local-first, generic for any game, MIT port of NoctAssetForge
- `.planning/phases/01-safety-nets-and-measured-baseline/01-CONTEXT.md`: decisions D-01..D-25 that carry forward (gate, manifest diff as declaration, schemas, packages, Node 26)
- `.planning/phases/01-safety-nets-and-measured-baseline/01-10-SUMMARY.md`: the `@diorama/schema` API (validate, parseJson, issue codes, runtime contract mirror) that the lock, rules and findings reuse
- `.planning/phases/01-safety-nets-and-measured-baseline/01-11-PLAN.md`: the spike's `RenderBackend` in `scripts/spike-rasterizer/`, the shape Phase 2 promotes
- `.planning/phases/01-safety-nets-and-measured-baseline/01-14-PLAN.md`: the rasterizer decision (painted and 2.5D only; pixel uses the buffer regardless)
- `.planning/phases/01-safety-nets-and-measured-baseline/*-SUMMARY.md`: what Phase 1 actually shipped (gate, manifest tool, packages, schemas); read the ones that exist when planning starts

### Research
- `.planning/research/SUMMARY.md`: Phase 2 implications, pitfalls 3, 5, 6, 7, 11, 13, 14
- `.planning/research/FEATURES.md`: the rule catalogue with ids, tiers and measurement methods (PX-01..14, CL-01..08, OL-01..06, TL-01..05), table stakes and anti-features
- `.planning/research/PITFALLS.md`: two engines from the port, checks gamed by agents, antialiasing and scaling, licence contamination, rules bloating context
- `.planning/research/ARCHITECTURE.md`: layer order, `Surface` seam, render pipeline stages, `ArtDirection` manifests, content-addressed cache
- `.planning/research/STACK.md`: `minisearch` 7.2.0, zod, deterministic PNG encode levels

### Repository rules and code
- `AGENTS.md`: workflow, image gate and the manifest-from-CI loop, `t()` in en and pt-BR, generic naming, skills and guides never name the sample
- `docs/ARCHITECTURE.md`: dependency rules and project layout rules the new pixel package and render module must follow
- `packages/schema/src/` (atlas.ts, files.ts, issues.ts): where the lock, rule and finding schemas join
- `packages/runtime/src/contract/atlas.ts`: the runtime contract version (`CONTRACT`) bumped by D-30
- `apps/cli/export.ts`, `apps/cli/cli.ts` (`inspect`, `check`), `apps/cli/png.ts`, `apps/cli/sheet-hash.ts`, `scripts/manifest.ts`: the paths `renderSheet`, checks and the gate touch
- `examples/soulkeeper/src/theme.ts`, `tests/fixtures/primitives/src/theme.ts`: the theme tokens the lock migration reads
- `~/Dev/noct-asset-forge-v2/core/pixel.ts` and `core/{asset,random,color,noise,packer,ui,theme}.ts`: the port sources (outside the repo, read only)

### External (rule sources named by research; fetch primary articles before citing)
- Derek Yu, Pixel Art Tutorial and Common Mistakes: https://www.derekyu.com/makegames/pixelart.html, https://www.derekyu.com/makegames/pixelart2.html
- Slynyrd, Pixelblog 1, Color Palettes: https://www.slynyrd.com/blog/2018/1/10/pixelblog-1-color-palettes
- Lospec, Pixel Art Outlines: https://lospec.com/articles/pixel-art-outlines
- Boris the Brave, Tileset Roundup (blob 47, Wang 16). Do not cite the Red Blob Games autotile page: it disclaims authorship of that material (found in research).

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `@diorama/schema` (Phase 1): strict zod schemas and `{ code, path, hint }` errors; the lock, rules, findings and new command I/O schemas go here.
- `apps/cli/png.ts`: PNG encode and decode; the indexed PNG (palette plus tRNS) encoder can build on it.
- `apps/cli/cli.ts` `inspect`: already prints quality numbers (`valueSpread`, `toneLevels`, `inkShare`, `loopGap`, `footSlide`, `boneDrift`, cells, grips); these get rule ids later and must keep working.
- `scripts/manifest.ts` and `apps/cli/sheet-hash.ts`: the hash manifest; D-30 needs them to report RGBA and atlas hashes separately.
- `packages/rig/` (skeleton, clips, gait, gear, items, presets): the generic rig PIX-04 builds on; pose computation stays, only the part drawing changes for pixel.
- `packages/core/src/packer.ts`: sheet packing (trim, pages of at most 4096 px); padding and the mask-to-tile map plug in here.
- `tests/fixtures/primitives/`: the Phase 1 synthetic fixtures project; pixel fixtures join the same gate.
- `scripts/spike-rasterizer/` (`RenderBackend`, after 01-11 lands): the interface to promote.

### Established Patterns
- Themes are TypeScript constants today (`PALETTES`, `VOLUMES`, `CAMERA` in a project's `src/theme.ts`), with tokens such as `robe`, `robeLit`, `robeDark` that already form ramps; the migration maps them into lock ramps.
- Engine code is deterministic and browser-safe in `packages/`; only the CLI and server touch `node:fs`.
- Export today runs every sheet through headless Chromium plus Vite (`apps/cli/export.ts`, 1381 lines; `apps/cli/cli.ts`, 2110 lines). New commands go in small modules, not into these files.
- Clips sample `t = frame / frames`; loops close exactly; transitions start and end on their still states. The pixel sampling (D-19) and animation checks (D-14) extend these rules.
- `apps/cli/lock.ts` is the process lock of `npm run example`; avoid the bare name "lock" for the style lock.

### Integration Points
- Export: `renderSheet` replaces the direct Chromium path in `apps/cli/export.ts`; the buffer backend serves pixel sheets.
- Check and CI: A1 findings make `npm run check` fail (D-22); fixtures join the `Image gate` job.
- Viewer: New project dialog (direction, preset, palette import), sheet display (nearest, integer zoom), previews from the server's `renderSheet`.
- Server: a route serving `renderSheet` output from the cache, behind the Phase 1 Host, Origin and token guard and the sandboxed workspace.
- Runtime and Phaser: atlas fields `lockHash`, `filter`, scale, padding, the mask-to-tile map; Phaser loader applies nearest and `roundPixels` per sheet.

</code_context>

<specifics>
## Specific Ideas

- The user wants public palettes (Lospec style) and their own palette, not only built-in presets.
- Animation must be verified as well made, not assumed: exact loop and transition checks plus filmstrip and onion-skin review images.
- Community practice for pixel characters avoids rotating pixels (jagged, RotSprite poor at 16 to 32 px); modular per-angle parts with hand-drawn frames where needed are the usual middle ground (Vapor Trails devlog, Pixelorama discussion 563, Blightbound toolchain article, composable sprites article).
- The user reviews and approves every rule-content pull request.

</specifics>

<deferred>
## Deferred Ideas

- A lock editing panel in the viewer (palette, ramps, overrides): Phase 5 UI work.
- An explicit, logged `fix` command for exact rules (not in Phase 2 requirements).
- A2 heuristics for pixel (PX-07 jaggies, PX-08 banding, PX-09 pillow shading, PX-11 dither overuse, PX-12 cluster noise), set-level checks and the slop report: Phase 3.
- The brush engine port from NoctAssetForge: Phase 3.

</deferred>

---

*Phase: 02-pixel-art-end-to-end*
*Context gathered: 2026-12-10*
