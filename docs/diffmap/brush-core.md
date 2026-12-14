# brush-core

Status: diverged
Decision: merge
Reason: The stroke style, the types and the public index keep Diorama's text and take only what the registry and the two dry-media brushes need from NoctAssetForge; geometry stays Diorama's, because the one function Noct adds has no caller.

## Evidence

Source: `~/Dev/noct-asset-forge-v2/core/brush/`.

| Module | Status | Decision | What changed |
| :--- | :--- | :--- | :--- |
| `styles/stroke-style.ts` | diverged | merge | 29 changed lines. `render` resolves the stroke's `renderer` in `brushRegistry` instead of calling `renderStroke`, as Noct does. `with()` stays Diorama's: Noct's deep merge of the `double` options is left out with the `double` brush. |
| `types.ts` | diverged | merge | 53 changed lines. Taken: `BuiltinBrushName` (`ribbon`, `clean`, `chalk`, `bristle`), `BrushName` as any registered name, `StrokeInput`, and the stroke options `grain` and `bristles`. Left out with their brushes: `DoubleLineOptions`, `StampStrokeConfig`, the `overshoot` and `double` options and the `'stamp'` renderer. |
| `index.ts` | diverged | merge | 71 changed lines. Exports `defineBrush`, `listBrushes`, `describeBrush`, `brushes`, the brush types and the parameter spec types, and imports the built-in brushes for their side effect. `Group`, the ops, stamps and the custom textures are not exported here (plan 03-19 holds `Group` and `symmetry`; the rest is left out). |
| `internal/geometry.ts` | diverged | keep Diorama | 54 changed lines. Noct re-exports `offsetPolygon`, `getPolygonSignedArea` and `filletPoints`, which no Diorama module reads through `geometry`, and adds `computeRibbonPoints`, which no module of Noct or Diorama calls: strokes reach the ribbon through `resolveTrajectory`, and `Path.toShape` builds its own. Not ported (D-42). |
| `internal/trajectory.ts`, `internal/stroker.ts` | same | keep Diorama | `chalk`, `bristle` and `ribbon` already use Diorama's `resolveTrajectory`; `stroker.ts` is identical, and `trajectory.ts` differs by 6 lines of imports. |
