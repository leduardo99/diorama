# brush-registry

Status: missing
Decision: take Noct
Reason: Diorama had no registry, only a fixed table of two renderers; the registry, `defineBrush` and the built-in brush list are taken from NoctAssetForge with their imports rewritten, minus the brushes no volume texture or ink line draws with (D-42).

## Evidence

Source: `~/Dev/noct-asset-forge-v2/core/brush/` (not a git repository, so the diff is the evidence: `diff -u <diorama file> <noct file>`, changed lines counted with `grep -c '^[-+][^-+]'`).

| Module | Status | Decision | What changed |
| :--- | :--- | :--- | :--- |
| `internal/brush-registry.ts` | missing | take Noct | Taken. `specDefaults`, `typeOfDefault` and `fingerprint` of Noct's `params.ts` are private helpers at the top of this file instead of a module of their own (30 changed lines against Noct). It imports `brushes/define.ts` for types only, because `define` imports `StrokeStyle`, which imports the registry. |
| `brushes/define.ts` | missing | take Noct | Taken. The `ParamSpec`, `ParamSpecs` and `ParamDescription` types of Noct's `params.ts` are declared here, next to the only API that takes them (31 changed lines). `defineBrush`, `listBrushes`, `describeBrush`, `extends`, the `path` geometry hook and the `override` flag are as in Noct. |
| `brushes/registry.ts` | missing | take Noct | Taken; re-exports the registry and the brush types (4 changed lines, the header). |
| `brushes/builtin.ts` | missing | merge | Registers `ribbon`, `clean`, `chalk` and `bristle` only. `sketch`, `double`, `profile`, `dashed` and `stamp` are left out (D-42), see [brush-renderers](brush-renderers.md) for the renderers and the next table for the two that are not renderers. |

## Left out (D-42)

| Brush | Reason |
| :--- | :--- |
| `profile` | Variable-width solid line through `Path.toShape`. No volume texture and no ink line draws with it: the ink line is `ribbon` or `clean`. |
| `dashed` | A geometry hook over `ribbon` that cuts the polyline into dashes. It needs `slicePolyline` and `polylineLength` of Noct's `internal/points.ts`, which Diorama's copy of `points.ts` has, but no caller needs dashes. `defineBrush` keeps the `path` hook, so a project can write one. |
| `params.ts` | The declarative parameter specs are shared by `defineBrush` and `definePrimitive`. `definePrimitive` is not ported (plan 03-19 leaves `ops/primitive.ts` out), so the three helpers and three types the registry needs live in `brush-registry.ts` and `define.ts`, and there is no `params.ts`. |
