# theme

Status: missing
Decision: superseded
Reason: NoctAssetForge's `defineTheme` returns its argument unchanged, and the style lock of Phase 2 replaces it with a checked file the whole project reads.

## Evidence

`~/Dev/noct-asset-forge-v2/core/theme.ts` has 31 lines: the `ThemeDefinition` interface (palette, ramps, strokes and shapes, with an open index signature) and `defineTheme`, an identity function that only gives autocompletion. Diorama has no such module in `packages/core/src`: a project keeps its tokens in its own theme file, which the template creates (`templates/project/src/theme.ts`).

Nothing is ported. The open index signature accepts any key, so it checks nothing, and the style lock (requirement LOCK-02, plan 02-04) will carry the same tokens in a strict schema. `defineTheme` must not appear in `packages/` or `apps/`; `tests/engine/no-duplicates.test.ts` fails if it does.
