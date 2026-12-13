# Phase 2 planning: notes for the Phase 1 session

Phase 2 was discussed and planned in a separate worktree (branch `claude/gsd-phase-2-planning-63abb4`) while Phase 1 was still executing. To avoid merge conflicts, this session wrote only under `.planning/phases/02-pixel-art-end-to-end/`. Every GSD write it skipped to STATE.md, ROADMAP.md or REQUIREMENTS.md is listed below, so the Phase 1 session can apply it when it merges this branch.

## Skipped writes to apply

### STATE.md
1. After discuss-phase (`state.record-session`). Session continuity becomes: `Stopped at: Phase 2 context gathered`, `Resume file: .planning/phases/02-pixel-art-end-to-end/02-CONTEXT.md`. Apply this only if Phase 2 planning is the latest activity when you merge; otherwise keep Phase 1's own stopped-at.
2. After plan-phase (`state.planned-phase --phase 2 --name "Pixel Art End to End" --plans <N>`). Record Phase 2 as planned with 23 plans (`--plans 23`). Do not change `current_phase` while Phase 1 is still executing.
3. Accumulated Context → Decisions. Add one line: `[Phase 2 planning]: style lock is style.lock.json (JSON); pixel characters use per-angle parts with integer translation (no pixel rotation); A1 failures let export write the sheet but fail check and CI; atlas-only declared change for lockHash/filter (D-30); see 02-CONTEXT.md D-01..D-45`.
4. Blockers/Concerns. Replace `[Phase 2]: PIX-04 ... has no research coverage yet` with `[Phase 2]: PIX-04 researched (02-RESEARCH.md); the template authoring cost is the largest in the phase and its first plan is a spike on a 32 px character`.

### ROADMAP.md (Phase 2 section)
5. Replace `**Plans**: TBD` with `**Plans**: 23 plans` and the plan list and wave notes (18 waves). `roadmap.annotate-dependencies 2` regenerates them from the PLAN frontmatter; run it after merging.
6. Success criterion 4 cites "a disallowed licence (NC, ND, unknown)". Add this after it: `on content stored in the repository (rule text and reference images); a cited source's own licence is recorded as provenance (D-36)`.
7. Canonical sources. Wherever the Red Blob Games autotile article is cited as a rule source, replace it with Boris the Brave's Tileset Roundup. Research found that the Red Blob page disclaims authorship.

### REQUIREMENTS.md
8. RULE-04. Change it to: "CI lints rules: schema valid, no disallowed licences (NC, ND, unknown) on content stored in the repository, no text aimed at an assistant, no hidden characters". This is D-36; the cited source's licence is provenance only.
9. LOCK-03. Optionally append: "(hash of the lock version plus the tokens and fields each sheet reads)". This is D-38.
10. No requirement moves phase. All 18 Phase 2 IDs are covered by plans.

## Requests to Phase 1 plans still running

11. **01-13 (sandboxed workspace).**
    - The write allowlist must cover `<project>/.diorama/cache/` (the per-project render cache, D-32) and `<project>/style.lock.json` (D-01).
    - The viewer preview route of Phase 2 serves `renderSheet` output through the workspace by asset id (D-29, D-45).
    - If 01-13 cannot cover these, Phase 2's first plan touching the workspace adds them. The relevant plan says so in its read_first.
12. **01-14 (rasterizer decision).** Nothing for Phase 2 to change: pixel uses the buffer backend regardless. Phase 2 promotes a real `RenderBackend` in the render pipeline. The spike's `RenderBackend` in `scripts/spike-rasterizer/` is a process-level benchmark, so Phase 2 renames one of the two so the symbol exists once (ARCH-08).

## Plan outcome

- 23 plans, 02-01 to 02-23, one pull request each, in the D-33 order. 18 waves; these pairs can run in parallel: 05+06, 09+21, 10+22, 11+23, 18+20.
- The plan checker passed on iteration 2. Iteration 1 found two blockers: the research open questions were not marked resolved, and 16 plans listed 15 or more files. Both were fixed: the questions now point at D-35..D-45, every large plan has a scope note, and five plans were split. Requirement coverage (18/18) and decision coverage (45/45) gates pass.
- Nine plans stop at a human checkpoint: 10 to 15 and 17 (rule approval, D-21; the 1x look of the character spike), 22 and 23 (viewer in English and Portuguese).
- Things the executing session should know:
  - 02-01 makes `createNoise2D` require a seed (today its fallback reaches `Math.random`).
  - 02-08 adds the `pixel` gate set, bumps the manifest to version 2 (per-set `platform`, D-42), and adds a `Pixel sheets on macOS` job inside `Types and tests`. 02-10 adds the `pixel-bad` set.
  - 02-17 changes `characters/figure/idle` in the fixtures on purpose (it gains facings) and adds a walk; that PR declares the change through the manifest loop.
  - 02-20 removes the game-wide `pixelArt` default that `withDiorama` turns on today (`packages/phaser/src/plugin.ts`), because D-31 applies nearest filtering per pixel texture. Games built with `withDiorama` will show 2.5D and painted sheets smooth when scaled; the PR must say so.
  - 02-21: on a cache miss the server queues the existing `export` job for that sheet and answers 202; the server never renders.
  - The only new dependency is `minisearch` 7.2.0 (02-10).
- Outside this phase: `.claude/CLAUDE.md` still says CI runs Node 22 and 24; the tree runs Node 26. Not edited here.

## Files written by this session

Everything is under `.planning/phases/02-pixel-art-end-to-end/`: `02-CONTEXT.md`, `02-DISCUSSION-LOG.md`, `02-RESEARCH.md`, `02-VALIDATION.md`, `02-PATTERNS.md`, `02-*-PLAN.md` and this file. No code, and no other planning file.

## GSD steps skipped on purpose

- `update_state` (discuss-phase) and `state.planned-phase` / `roadmap.annotate-dependencies` (plan-phase): see items 1, 2 and 5.
- discuss-phase and plan-phase auto-advance: execution waits for Phase 1 to finish.
- `intel api-surface` (it writes `.planning/intel/`, outside the Phase 2 folder). Regenerate it in the Phase 1 session if you want it.
- The UI-SPEC gate. The user chose to plan without a UI-SPEC: the viewer scope is D-28 and D-37 only.
