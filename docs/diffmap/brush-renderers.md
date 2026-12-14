# brush-renderers

Status: diverged
Decision: merge
Reason: `ribbon` keeps Diorama's copy, `chalk` and `bristle` are taken from NoctAssetForge, the dispatch module is superseded by the registry, and `sketch`, `double` and `stamp` are left out because no volume texture or ink line draws with them (D-42).

## Evidence

Source: `~/Dev/noct-asset-forge-v2/core/brush/internal/renderers/`. Every renderer is a function `(ctx, points, attrs, closed) => void` that draws with a canvas context and reads its seed from `attrs.seed`.

| Module | Status | Decision | What changed |
| :--- | :--- | :--- | :--- |
| `ribbon.ts` | diverged | keep Diorama | 17 changed lines. Noct's copy adds `renderer === 'sketch'` branches (more passes, more jitter, a tapered start) and imports `../../../random.js`. Diorama's draws `'clean'` and `'ribbon'` only and imports `@diorama/core/random`. Its canvas calls are the image gate's, and `tests/engine/brushes.test.ts` holds the hash of what it draws. |
| `chalk.ts` | missing | take Noct | Taken: dry-media stroke, seeded paper-tooth noise. `createNoise2D` comes from `@diorama/core/noise`, which requires a seed; the `(attrs as any).intensity` cast is a typed option. |
| `bristle.ts` | missing | take Noct | Taken: fibers along the trajectory, each with its own seeded `createRng`. Only the `createRng` import changed (4 changed lines). |
| `index.ts` (`renderStroke`) | diverged | superseded | Deleted. It was a table of two renderers with their defaults; the brush registry holds the same defaults as brush parameters and resolves any registered name, so the module would exist twice. |
| `sketch.ts` | missing | left out (D-42) | A multi-pass hand-drawn stroke with corner overshoot. No volume texture and no ink line draws with it. |
| `double.ts` | missing | left out (D-42) | Twin parallel border lines for crests and frames. Nothing the finishes draw is a double line. |
| `stamp.ts` | missing | left out (D-42) | Draws a raster stamp along a line. The stamp images and their loader are left out too (plan 03-19), because they skew on faces and their licence was never verified. A stroke whose `renderer` is `'stamp'` throws `Unknown brush "stamp"` and lists the registered brushes. |
