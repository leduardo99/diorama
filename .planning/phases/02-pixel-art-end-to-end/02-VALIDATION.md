---
phase: "2"
slug: "pixel-art-end-to-end"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-10"
---

# Phase 2 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Derived from `02-RESEARCH.md` §Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | The repository's own runner `tests/run.ts` over plain `tsx` scripts named `*.test.ts`, suites `engine, docs, runtime, server, viewer, phaser, cli` (no jest or vitest) |
| **Config file** | none; `tests/run.ts` is the config. New tests go under an existing suite folder (a new folder is not discovered) |
| **Quick run command** | `npx tsx tests/<suite>/<file>.test.ts` (the task's own test file) and `npx tsc --noEmit -p .` |
| **Full suite command** | `npm test && npx tsc --noEmit -p . && npx tsc --noEmit -p apps/viewer` |
| **Image gate** | `npm run manifest -- check` against `tests/gate/exports-manifest.json` (CI on linux-x64 writes the corrected manifest; a Mac cannot), plus `--set pixel` on macOS (D-42) |
| **Estimated runtime** | quick ~5–30 s per file; full suite several minutes (export of fixtures and sample) |

---

## Sampling Rate

- **After every task commit:** the task's own test file and `npx tsc --noEmit -p .`
- **After every plan wave:** full suite command, `npm run test:docs`, `npm run docs:api` when a public API changed, image gate in CI
- **Before `/gsd-verify-work`:** full suite green, image gate green on linux-x64, pixel set green on macOS
- **Max feedback latency:** 60 seconds for the quick command

---

## Per-Requirement Verification Map

Task IDs are filled when plans are finalized; each plan's `<verify>` blocks carry the exact commands.

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| REND-01 | export, check, inspect and viewer call one `renderSheet`; the Chromium backend's output equals today's | integration + gate | `npx tsx tests/cli/render-sheet.test.ts`; gate | ❌ W0 | ⬜ pending |
| REND-02 | cache key covers closure content, engine hash, lock read-set, backend, options; unrelated edit hits; each input kind misses; eviction | unit | `npx tsx tests/cli/render-cache.test.ts` | ❌ W0 | ⬜ pending |
| LOCK-01 | lock schema accepts presets and rejects each bad shape with `{code,path,hint}` | unit | `npx tsx tests/engine/style-lock-schema.test.ts` | ❌ W0 | ⬜ pending |
| LOCK-02 | unknown token rejected; migrated sample and fixtures export with unchanged pixel hashes | unit + gate | `npx tsx tests/engine/palette-tokens.test.ts`; gate | ❌ W0 | ⬜ pending |
| LOCK-03 | token edit re-renders exactly the readers; `atlas.lockHash` from the read-set (D-38) | integration | `npx tsx tests/cli/lock-rerender.test.ts` | ❌ W0 | ⬜ pending |
| PIX-01 | buffer primitives exact against golden matrices; no browser; no float accepted | unit | `npx tsx tests/engine/pixel-buffer.test.ts` | ❌ W0 | ⬜ pending |
| PIX-02 | palette snap, integer transforms only, no gradient API | unit | `npx tsx tests/engine/pixel-api.test.ts` | ❌ W0 | ⬜ pending |
| PIX-03 | indexed PNG round trip; decode expands to RGBA; atlas `filter` and scale; Phaser nearest per texture | unit + phaser + gate | `npx tsx tests/engine/png-indexed.test.ts`; `npm run test:phaser` | ❌ W0 | ⬜ pending |
| PIX-04 | 4-facing character with idle and walk: jitter, angle distance, loop closure | integration | `npx tsx tests/cli/pixel-character.test.ts` | ❌ W0 | ⬜ pending |
| CHK-01 | finding schema; every check emits valid findings | unit | `npx tsx tests/engine/findings.test.ts` | ❌ W0 | ⬜ pending |
| CHK-02 | each A1 check: good fixture clean, bad fixture fails exactly on its rule | integration | `npx tsx tests/cli/direction-conformance.test.ts` | ❌ W0 | ⬜ pending |
| CHK-08 | review images (gray, silhouette, flipped, 1x, side by side, filmstrip, onion skin) deterministic | unit | `npx tsx tests/engine/review-images.test.ts` | ❌ W0 | ⬜ pending |
| RULE-01, RULE-04 | rule schema and lint (stored-content licence, hidden characters, text aimed at an assistant) | unit | `npx tsx tests/docs/rules.test.ts` | ❌ W0 | ⬜ pending |
| RULE-03 | `rules search` returns at most 5, scoped, deterministic order; index current | unit | `npx tsx tests/cli/rules-search.test.ts` | ❌ W0 | ⬜ pending |
| RULE-05 | every measurable rule has a check, every check cites a rule | unit | `npx tsx tests/docs/rules.test.ts` | ❌ W0 | ⬜ pending |
| ARCH-04 | direction registry and conformance suite | integration | `npx tsx tests/cli/direction-conformance.test.ts` | ❌ W0 | ⬜ pending |
| ARCH-08 | diff-map pages per module; no duplicate `RenderBackend`, `BAYER_4X4` or other ported symbols | unit | `npx tsx tests/engine/no-duplicates.test.ts` | ❌ W0 | ⬜ pending |
| D-12 | blob reduction yields 47; composer covers all 47 masks; coverage and shared-edge checks | unit | `npx tsx tests/engine/autotile.test.ts` | ❌ W0 | ⬜ pending |
| D-44 | `pixel` imports only core; rig may import pixel | unit | `npx tsx tests/engine/boundary.test.ts` | ✅ update | ⬜ pending |
| D-30 | schema and runtime atlas types in sync after new fields | unit | `npx tsx tests/runtime/contract.test.ts` | ✅ update | ⬜ pending |
| D-28, D-37 | strings in both locales; nearest only for pixel sheets | viewer | `npm run test:viewer` | ✅ update | ⬜ pending |
| docs | new commands documented; snippets compile; sample not named | docs | `npm run test:docs` | ✅ update | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `tests/fixtures/pixel/`: good fixtures project (prop, tile set, ramp, blob set, 4-facing character)
- [ ] `tests/fixtures/pixel-bad/`: one labelled bad fixture per A1 rule, with `expected-findings.json`
- [ ] The new test files named in the map above
- [ ] CI: gate steps with `--set pixel`, and the macOS job wired into `Types and tests` with `needs`
- [ ] `tests/engine/boundary.test.ts`: layer table and self-test rows for `pixel`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| New project dialog in en and pt-BR, nearest for pixel sheets, smooth for painted | D-28, D-37 | Visual; AGENTS.md asks for screenshots | `npm run view` on a free port, create a pixel project from a preset and from an imported palette, screenshot both locales |
| Pixel scene in the Phaser bench looks crisp at integer zoom | PIX-03, D-31 | Visual | open `/packages/phaser/demo/` pixel scene, screenshot |
| Rule texts are in Diorama's own words and the sources were read | D-21, D-36 | Judgment and licence review | maintainer approves each rules pull request |
| Templates and the fixture character read well at 1x | PIX-04, D-18 | Judgment rule (J) | review the filmstrip and onion-skin images produced by `inspect` |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
