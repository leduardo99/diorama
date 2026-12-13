# random

Status: diverged
Decision: keep Diorama
Reason: NoctAssetForge's `createRng` falls back to `Date.now()` without a seed, so the same source draws other pixels on every export, while Diorama's throws.

## Evidence

`diff -u packages/core/src/random.ts ~/Dev/noct-asset-forge-v2/core/random.ts` changes 11 lines (`grep -c '^[-+][^-+]'`). The differences:

- The module header says `NoctAssetForge` instead of `Diorama`.
- `createRng(seed: number | string = Date.now())` in NoctAssetForge; `createRng(seed: number | string)` in Diorama, which throws when the seed is `undefined` or `null` and names `pieceRng(ctx)` and `effectRng(ctx, salt)` as the way to get one in a scenery piece or an effect.
- The doc comment of Diorama's `createRng` says why the seed is required.

Everything else in the file (the Mulberry32 generator, `hashString`, `pick`, `shuffle` and the rest of the `Rng` object) is the same.

The clock default is exactly what the determinism rule forbids (`tests/engine/determinism.test.ts`), so nothing is taken from NoctAssetForge here.
