# The NoctAssetForge diff map

Diorama and NoctAssetForge (MIT, owned by the same person) share an ancestor, and the shared base of `@diorama/core` exists in both. This folder records, module by module, what the two have in common, where they differ and which one the repository keeps. It is written once, before any pixel-art code is ported, so no module enters the repository from the other tree without a recorded reason.

## The rule

- **Diorama is the base.** The image gate and every exported sheet depend on it. A module of NoctAssetForge enters only when Diorama lacks it or when it is provably better, and each case has a page here with its reason.
- **A duplicate is deleted in the pull request that adds its replacement.** There is no `legacy` or `compat` folder under `packages/` or `apps/`.
- **No module exists twice.** `tests/engine/no-duplicates.test.ts` reads this index and fails when a page is missing or lacks its fields, when the ordered-dither matrix is defined more than once, when `interface RenderBackend` does not exist exactly once, when a symbol that only NoctAssetForge has (`PixelCanvas`, `defineTheme`) appears, and when a folder named `legacy` or `compat` exists.
- The brush engine of NoctAssetForge is covered module by module as its parts are merged: the registry, the built-in brushes, their renderers and the stroke style are in [brush-registry](brush-registry.md), [brush-renderers](brush-renderers.md) and [brush-core](brush-core.md); the shape helpers (`mirror`, `revolve`, `Group`) and the surface patterns are in [brush-ops](brush-ops.md). Only what the volume textures and the cutout ink line draw with is merged (D-42); each page names what is left out and why.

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
| [asset](asset.md) | diverged | keep Diorama |
| [random](random.md) | diverged | keep Diorama |
| [color](color.md) | same | keep Diorama |
| [noise](noise.md) | diverged | keep Diorama |
| [packer](packer.md) | same | keep Diorama |
| [ui](ui.md) | same | keep Diorama |
| [theme](theme.md) | missing | superseded |
| [pixel](pixel.md) | missing | superseded |
| [brush-registry](brush-registry.md) | missing | take Noct |
| [brush-renderers](brush-renderers.md) | diverged | merge |
| [brush-core](brush-core.md) | diverged | merge |
| [brush-ops](brush-ops.md) | missing | take Noct |

## The base check

Before this map was written, the paths that the Phase 2 plans build on were checked on `main` (the packages and apps, the workspace sandbox, the exporter files, the gate manifest, the theme files of the template and the fixtures) and all exist. Two things the check found inside Diorama itself, which the same rule covers:

- The ordered-dither matrix was defined in `packages/core/src/noise.ts` and again in both export runner pages. It is defined once now (see [noise](noise.md)).
- `apps/cli/render/backend.ts` holds the only `interface RenderBackend`: the render pipeline's. The spike's benchmark harness (`scripts/spike-rasterizer/backends.ts`) calls its own `SpikeBackend`, and the test requires exactly one. The spike also keeps its own port of the matrix and the runner's alpha post-processing (`scripts/spike-rasterizer/canvas-shim.ts`), which is outside the folders the test scans (it scans `packages/` and `apps/`).
