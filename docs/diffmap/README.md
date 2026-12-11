# The NoctAssetForge diff map

Diorama and NoctAssetForge (MIT, owned by the same person) share an ancestor, and the shared base of `@diorama/core` exists in both. This folder records, module by module, what the two have in common, where they differ and which one the repository keeps. It is written once, before any pixel-art code is ported, so no module enters the repository from the other tree without a recorded reason.

## The rule

- **Diorama is the base.** The image gate and every exported sheet depend on it. A module of NoctAssetForge enters only when Diorama lacks it or when it is provably better, and each case has a page here with its reason.
- **A duplicate is deleted in the pull request that adds its replacement.** There is no `legacy` or `compat` folder under `packages/` or `apps/`.
- **No module exists twice.** `tests/engine/no-duplicates.test.ts` reads this index and fails when a page is missing or lacks its fields, when the ordered-dither matrix is defined more than once, when more than one `interface RenderBackend` exists, when a symbol that only NoctAssetForge has (`PixelCanvas`, `defineTheme`) appears, and when a folder named `legacy` or `compat` exists.
- The brush engine of NoctAssetForge is not covered here: it waits for Phase 3.

## The method

NoctAssetForge is not a git repository, so there is no history to read and the diff is the evidence. For each module:

```
diff -u packages/core/src/<module>.ts ~/Dev/noct-asset-forge-v2/core/<module>.ts
```

The changed lines are counted with `grep -c '^[-+][^-+]'` on that output, and each page lists the symbols that differ. A page has three labelled lines that the test reads, then its evidence:

- `Status:` is `same`, `diverged` or `missing` (missing means Diorama has no such module).
- `Decision:` is `keep Diorama`, `take Noct`, `merge`, `rewrite` or `superseded`.
- `Reason:` is one line.

## The modules

| Module | Status | Decision |
| :--- | :--- | :--- |
| asset | pending | pending |
| [random](random.md) | diverged | keep Diorama |
| color | pending | pending |
| noise | pending | pending |
| packer | pending | pending |
| ui | pending | pending |
| theme | pending | pending |
| pixel | pending | pending |
