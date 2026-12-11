# packer

Status: same
Decision: keep Diorama
Reason: The packing code is identical and the sheet layout of every export depends on it, so any change would move pixels.

## Evidence

`diff -u packages/core/src/packer.ts ~/Dev/noct-asset-forge-v2/core/packer.ts` changes 8 lines (`grep -c '^[-+][^-+]'`), all in comments: the header name, and "2D" added to the descriptions of `packGrid` and `packCompact`. The algorithms (`packGrid`, `packCompact`, the growing rectangle bin packing) are the same.
