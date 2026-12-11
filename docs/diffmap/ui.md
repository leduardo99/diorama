# ui

Status: same
Decision: keep Diorama
Reason: Only the names in the comments differ (the draw layer is called `@core/brush` in NoctAssetForge), and the HUD pieces are the same.

## Evidence

`diff -u packages/core/src/ui.ts ~/Dev/noct-asset-forge-v2/core/ui.ts` changes 8 lines (`grep -c '^[-+][^-+]'`), all in comments: the header name, `@diorama/draw` against `@core/brush`, the guide reference (`@diorama/volume` against `@core/volume`) and "with brush paths" against "with `@diorama/draw` paths". The exported interface assets and their roles are the same.
