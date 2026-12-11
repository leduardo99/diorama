# color

Status: same
Decision: keep Diorama
Reason: The two files differ only in the module header and one comment, so there is nothing to take.

## Evidence

`diff -u packages/core/src/color.ts ~/Dev/noct-asset-forge-v2/core/color.ts` changes 4 lines (`grep -c '^[-+][^-+]'`): the header names `NoctAssetForge` instead of `Diorama`, and one comment says "theme tokens (src/theme.ts)" where the other says "_theme tokens". The functions are the same.
