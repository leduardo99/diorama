# noise

Status: diverged
Decision: keep Diorama
Reason: NoctAssetForge only adds helpers that no Phase 2 code reads, and it has the same unseeded fallback to `Math.random` that Diorama closes here.

## Evidence

`diff -u packages/core/src/noise.ts ~/Dev/noct-asset-forge-v2/core/noise.ts` changes 86 lines (`grep -c '^[-+][^-+]'`) once Diorama's own integer matrix is counted. The symbols that differ:

| Symbol | In NoctAssetForge | In Diorama | Decision |
| :--- | :--- | :--- | :--- |
| `createNoise3D`, `NoiseFunction3D` | yes | no | missing, not needed in Phase 2 |
| `FbmOptions`, `fbm2D` | yes | no | missing, not needed in Phase 2 |
| `mapRange`, `clamp` | yes | no | missing, not needed in Phase 2 |
| `createNoise2D(seed?)` | falls back to `Math.random` inside simplex-noise when `seed` is `undefined` | the same fallback before this change; now throws when `seed` is `undefined`, as `createRng` does | keep Diorama's |
| `BAYER_4X4` | one copy, floats | the float matrix, now derived from the integer matrix `BAYER_4X4_LEVELS` | keep Diorama's |

If a later phase needs one of the missing helpers, it is taken on demand, per function and with a test, and its page entry here changes to `merge`.

## The ordered-dither matrix

The matrix `BAYER_4X4_LEVELS` is the only definition in `packages/` and `apps/`. The two export runner pages (`apps/cli/runner.html` and `apps/cli/sheet-runner.html`) used to keep a copy each and now import `BAYER_4X4` from `@diorama/core/noise`. The values are the same (`(v + 0.5) / 16` over the same integers), so no image changes.
