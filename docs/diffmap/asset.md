# asset

Status: diverged
Decision: keep Diorama
Reason: Diorama's contract is stricter and more documented (the exporter always supplies `frameIndex` and `frameCount`, and the `data` field is checked per role), and the exported atlases depend on it.

## Evidence

`diff -u packages/core/src/asset.ts ~/Dev/noct-asset-forge-v2/core/asset.ts` changes 33 lines (`grep -c '^[-+][^-+]'`), all of them in comments, names or one error message, except for two fields:

- `frameIndex` and `frameCount` are required in Diorama and optional in NoctAssetForge. Diorama's exporter always passes both, so `t = frameIndex / frameCount` type checks without a default.
- The doc comment of `data` says that with an engine `role` (prop, tile, ui and the rest) the export refuses a field that role does not have, and that data with no such role is the game's own. NoctAssetForge's says nothing of roles.
- The header, the paths in the comments (`@core/brush`, `@core/pixel` against `@diorama/draw`, `@diorama/volume`, `@diorama/rig`) and the error text `Failed to acquire a canvas drawing context` differ by name only.

Nothing in NoctAssetForge's version is better, so nothing is taken from it.
