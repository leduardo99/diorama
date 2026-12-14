# brush-ops

Status: missing
Decision: take Noct
Reason: Diorama had no `mirror`, `revolve` or `Group`, and the cutout pieces draw symmetric closed shapes and move them as groups (D-41), so those two modules are taken from NoctAssetForge; everything else in its ops, textures and stamps is left out because no volume texture and no ink line uses it (D-42), and the surface patterns the volume finish draws are new code, since Noct has none.

## Evidence

Source: `~/Dev/noct-asset-forge-v2/core/brush/` (not a git repository, so the diff is the evidence: `diff -u <diorama file> <noct file>`, changed lines counted with `grep -c '^[-+][^-+]'`).

| Module | Status | Decision | What changed |
| :--- | :--- | :--- | :--- |
| `ops/symmetry.ts` | missing | take Noct | Taken as `packages/draw/src/ops/symmetry.ts`, with its `mirror` and `revolve` (the file is called `symmetry`, the functions are not). 4 changed lines: the header names `@diorama/draw` and the cutout use. `mirror` of a `Shape` is the union of the shape and its `flip`, and of a `Path` the path and its reversed reflection, joined; `revolve` mirrors a half profile into a closed lathe silhouette. |
| `shapes/group.ts` | missing | take Noct | Taken as `packages/draw/src/shapes/group.ts`. 11 changed lines: the header, the two `types.js` imports merged into one and doc comments on the two exported types that had none. Every import it needs (`AnchorSet`, `resolvePivot`, the point visitors, `boundsFromExtents`) was already in Diorama's `internal/`. |
| Surface patterns (`cobble`, `shingle`, `planks`, `blocks`, `weave`, `grain`) | missing | new in Diorama | Noct has no pattern library (`grep -ril 'cobble\|shingle'` over its brush tree finds nothing), so this is new code in `packages/volume/src/patterns.ts`, not a port, and the row is here only so the page covers the half. Its `textures/` has `hatch`, `stipple`, `grit` (Diorama already has them, see [brush-renderers](brush-renderers.md)), `custom` and `stamp-scatter` (left out below). The patterns replace the two left-out screen-space textures for volume faces (D-36). |

## Left out (D-42)

| Module | Status | Decision | Reason |
| :--- | :--- | :--- | :--- |
| `ops/model.ts` | missing | left out (D-42) | The modeling operations (`extrude`, `sweep` and the like, 239 lines) are authoring helpers. No volume texture and no ink line calls one: volumes are built by `@diorama/volume`, cutout pieces by shapes and paths. |
| `ops/primitive.ts` | missing | left out (D-42) | `definePrimitive` and its parameter specs (222 lines), the editor's way to publish a parametric shape. No texture and no ink line needs it, and it is the only other user of `params.ts`. |
| `ops/place.ts` (`align`, `distribute`) | diverged | left out (D-42) | Diorama's `place.ts` already holds `attach` and `scatterAlong`; Noct's adds `align` and `distribute` (66 changed lines), which lay out an editor's selection. A cutout puppet is placed by the rig, not by aligning shapes. |
| `params.ts` | missing | left out (D-42) | The declarative parameter specs of `defineBrush` and `definePrimitive`. With `definePrimitive` out, the three helpers and three types the brush registry needs are private to `internal/brush-registry.ts` and `brushes/define.ts` (see [brush-registry](brush-registry.md)). |
| `textures/custom.ts` | missing | left out (D-42) | A texture from a user callback in screen space. A screen-space texture swims when a face turns (D-36), and the surface patterns, which are anchored in the face's own plane, replace it. |
| `textures/stamp-scatter.ts` | missing | left out (D-42) | Scatters raster stamps over a shape in screen space. It swims on a turning face for the same reason, and the patterns replace it. |
| `stamps/stamp-asset.ts` | missing | left out (D-42) | Loads a raster stamp. A raster accent skews on a face, its licence was never verified, and no volume texture or ink line needs it. No stamp image is in Noct's brush tree or in this repository (T-03-39). |
| `internal/renderers/stamp.ts` | missing | left out (D-42) | The `stamp` stroke renderer, with the same reasons as the stamp asset. The test `tests/engine/no-duplicates.test.ts` fails when `renderStampStroke` appears (see [brush-renderers](brush-renderers.md)). |

## Where the pattern library lives

In `@diorama/volume`, not in `@diorama/core`. Its only consumers are the two finishes of a volume face (the painterly and the cutout one), and both are in volume; a `@diorama/core/texture` export would widen core and its boundary rules for no second consumer. The module imports only `@diorama/core/random` and `/noise` and draws nothing, so a later move would be a relocation. The research leaned the other way because it assumed the stamp scatter would also consume the patterns, and D-42 left that out.
