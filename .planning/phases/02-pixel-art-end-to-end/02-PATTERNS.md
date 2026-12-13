# Phase 2: Pixel Art End to End - Pattern Map

**Mapped:** 2026-12-10
**Files analyzed:** 41 new or modified files, grouped by D-33 pull request
**Analogs found:** 38 / 41 (3 have no real analog)
**Basis:** the tree at the start of Phase 2 planning. Line numbers come from this worktree and drift as Phase 1 plans land, so re-grep the symbol, not the number. Every analog path below is git-tracked source (no `.gsd/capabilities` mirrors exist in this repo).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `apps/cli/render/render-sheet.ts` | service | request-response (pipeline) | `apps/cli/export.ts` `exportSingleAsset` + `scripts/spike-rasterizer/backends.ts` | role-match |
| `apps/cli/render/backends/chromium.ts` | service (backend) | request-response | `scripts/spike-rasterizer/backends.ts` `chromiumBackend`; `apps/cli/export.ts` `exportSingleAsset`/`exportGroupSheet` | exact |
| `apps/cli/render/backends/pixel.ts`, `pixel-worker.ts` | service | transform | `scripts/spike-rasterizer/backends.ts` `napiBackend` + `worker.ts` | role-match |
| `apps/cli/render/cache.ts` | service | file-I/O | `apps/cli/sheet-hash.ts` (sha256, canonicalJson), `apps/cli/trash.ts` | partial |
| `apps/cli/render/closure.ts` | utility | file-I/O | `apps/cli/sources.ts` `createSourceReader` | exact |
| `apps/cli/render/engine-hash.ts` | utility | transform | `apps/cli/sheet-hash.ts` `sha256` | partial |
| `apps/cli/render/atlas.ts` | utility | transform | `apps/cli/export.ts` `writeAtlas` | exact |
| `apps/cli/png.ts` (modify: color type 3 + tRNS) | utility | transform | itself (`encodePng`, `decodePng`) | exact |
| `apps/cli/sheet-hash.ts` (modify: report RGBA and atlas hash apart) | utility | transform | itself | exact |
| `scripts/manifest.ts` (modify: per-set `platform`, `--expect atlas-only`, `--set pixel`) | utility | batch | itself | exact |
| `apps/cli/commands/{style-lock,palette-import,rules,cache,findings}.ts` | controller (CLI command) | request-response | `apps/cli/cli.ts` commands (`check`, `layout`, `newProject`) + `USAGE` | role-match |
| `apps/cli/cli.ts` (modify: dispatch, USAGE, `check`, `inspect`) | controller | request-response | itself | exact |
| `apps/cli/layout.ts` (modify: rule 1 learns `style.lock.json`, `.diorama/`) | utility | request-response | itself, `ROOT_FILES`/`ROOT_DIRS` | exact |
| `packages/schema/src/{lock,rule,finding,render}.ts` | model (schema) | transform | `packages/schema/src/config.ts`, `files.ts`, `atlas.ts` | exact |
| `packages/schema/src/atlas.ts` + `packages/runtime/src/contract/{atlas,version}.ts` (D-30) | model | transform | itself; `tests/runtime/contract.test.ts` | exact |
| `packages/pixel/src/{buffer,palette,primitives,ascii,raster,outline,dither,transform,autotile,oklab,asset}.ts` | utility/service | transform | `packages/core/src/{asset,color,random,packer}.ts`; `packages/draw/src/ops` for style | role-match |
| `packages/pixel/src/checks/<rule>.ts` (A1 checks) | utility | transform | `packages/rig/src/verify.ts` (`checkClip`) + `apps/cli/cli.ts` `qualityOf` | role-match |
| `packages/pixel/src/review/*.ts` | utility | transform | `apps/cli/cli.ts` `contact` (`paintContactBand`, gray) | role-match |
| `packages/rig/src/pixel/{character,parts,mirror,sampling}.ts`, `templates/` | service | transform | `packages/rig/src/{character,pose,gear-asset,clips}.ts` | role-match |
| `rules/<ID>.json`, `rules/index.json` | config/data | batch | none exact; `tests/gate/exports-manifest.json` (committed generated artifact + test proving current) | partial |
| `style.lock.json` (every project) + generated typed token file | config | CRUD | `examples/soulkeeper/src/theme.ts`, `tests/fixtures/primitives/src/theme.ts` | role-match |
| `tests/fixtures/pixel/`, `tests/fixtures/pixel-bad/` | test fixture | file-I/O | `tests/fixtures/primitives/` | exact |
| `tests/engine/*.test.ts`, `tests/cli/*.test.ts` (new tests) | test | request-response | `tests/engine/schema.test.ts`, `tests/engine/boundary.test.ts`, `tests/cli/layout.test.ts` | exact |
| `tests/engine/boundary.test.ts` (modify: add `pixel` layer) | test | transform | itself | exact |
| `scripts/generate-api-docs.ts` (modify: add `@diorama/pixel`) | config | batch | itself | exact |
| `.github/workflows/ci.yml` (modify: macOS pixel job, aggregate) | config | event-driven | itself, `gate` + `result` jobs | exact |
| `packages/phaser/src/loader.ts`, `sheets.ts` (modify: nearest, roundPixels) | service | event-driven | itself (`addSheetTexture`) | exact |
| `packages/phaser/demo/` pixel scene | component | event-driven | existing demo scenes | role-match |
| `apps/viewer/src/modals/new-modal.tsx` (modify: direction + palette picker) | component | request-response | itself | exact |
| `apps/viewer/src/components/asset-thumb.tsx`, `styles/app.css` (filter from atlas) | component | request-response | itself | exact |
| `apps/viewer/src/i18n/{en,pt-BR}.ts` | config | CRUD | existing keys | exact |
| `apps/server/src` render route | controller | request-response | existing sheet route in `apps/server/src/app.ts` | role-match |
| `docs/ARCHITECTURE.md`, `docs/diffmap/<module>.md` | doc | n/a | `docs/ARCHITECTURE.md` | role-match |

## Pattern Assignments

### `apps/cli/render/backends/chromium.ts` and `render-sheet.ts` (service, request-response)

**Analog 1 (the interface to promote):** `scripts/spike-rasterizer/backends.ts` lines 44-47 and 56-79.

```typescript
export interface RenderBackend {
  name: 'chromium' | 'napi';
  render(sheets: string[], outDir: string, options: RenderOptions): Promise<RenderResult>;
}
```

The spike interface is batch and path-based (it spawns the exporter and copies outputs). The real one must be per-sheet and return bytes (`{ png, atlas }`) so the cache can store them. Keep `name`, key by direction (D-24 of Phase 1), and delete or re-import from the spike so there is one `RenderBackend` (D-34 rule: no module twice). Do not copy the `rmSync` + `runMeasured` child-process dance; the real backend calls the exporter functions in-process.

**Analog 2 (what the Chromium backend wraps):** `apps/cli/export.ts` `exportSingleAsset` (line 503) takes `(lane: RunnerLane, task: AssetTask, assetsDir, args)`; `exportGroupSheet` (line 739) is the second method of D-40. Its three steps are the backend body:

```typescript
// 1. declare: what the sheet declares (scale and size)
runner.page.evaluate((request) => window.__ASSET_RUNNER__!.declare(request), sheet)
// 2. render at the sheet's device scale
page.evaluate((request) => window.__ASSET_RUNNER__!.render(request), { project: task.project, ...sheet, preview: Boolean(args.mockup), scale: finalScale })
// 3. metadata -> frames -> atlas (writeAtlas)
```

Wrap, do not rewrite: `exportSingleAsset` writes files itself (`outputPath`, `jsonRelPath`, `stat`). Refactor in PR 2 so it returns `{ png: Buffer, atlas }` and the writer moves out; the manifest must show zero change. Keep `withTimeout(...)` wrappers and `SheetError` as they are.

**Atlas write pattern to reuse (apps/cli/render/atlas.ts), `apps/cli/export.ts` 727-733:**

```typescript
async function writeAtlas(file: string, atlas: unknown, error: (lines: string) => Error): Promise<void> {
  const text = JSON.stringify(atlas, null, 2);
  const checked = parseAtlas(text, basename(file));
  if (!checked.ok) throw error(`the atlas ... does not fit the schema, so it was not written:\n${checked.lines.join('\n')}`);
  await writeFile(file, text, 'utf-8');
}
```

Every atlas, pixel included, goes through `parseAtlas` before it is written (strict schema is the guard for the D-30 fields).

---

### `apps/cli/render/closure.ts` (utility, file-I/O) - import closure for the cache key

**Analog:** `apps/cli/sources.ts` `createSourceReader` (lines 87-106), already built to follow a sheet's relative-import chain:

```typescript
const IMPORT_RE = /(?:from|import)\s*['"]([^'"]+)['"]/g;
...
export function createSourceReader(): (entry: string) => Promise<SourceScan> {
  const nodes = new Map<string, Promise<{ parsed: ParsedFile; imports: string[] } | null>>();
  ...
  return async (entry) => { const scan = { engines: new Set(), newest: 0 }; const seen = new Set<string>(); const pending = [entry]; ... };
}
```

Extend it (or add a sibling) to return the list of closure files and hash their content, not `mtime` (D-32: never a timestamp). Header note in `sources.ts` says only relative imports are followed and engine packages do not count, so the cache key needs `engine-hash.ts` for `@diorama/*`.

**Hashing helpers to copy for cache keys** (`apps/cli/sheet-hash.ts` 37-56): `sha256(...parts)` and `canonicalJson(value)` (sorted keys, `-0` as `0`). Import `canonicalJson`; do not re-implement. `byCodeUnit` comparator is module-private there: export it rather than copy.

---

### `apps/cli/png.ts` modify: indexed PNG (PIX-03, D-41) (utility, transform)

**Analog:** the file itself. Existing structure to extend:

- Decoder only accepts `colorType === 6 || 2` (line 36-37): `if (colorType !== 6 && colorType !== 2) throw new Error(...)`. Add color type 3 reading `PLTE` and `tRNS` chunks in the same chunk loop (`if (type === 'IHDR') {...} else if (type === 'IDAT') {...}`) and expand to RGBA so `hashPixels` in `sheet-hash.ts` keeps working with `channels === 4`.
- Encoder pattern to copy for the new `encodeIndexedPng`: private `chunk(type, data)` closure (len, body, crc32), `ihdr` 13 bytes with `ihdr[8] = 8; ihdr[9] = 6`, filter loop, `deflateSync(raw, level === undefined ? {} : { level })`. For indexed use `ihdr[9] = 3`, add `chunk('PLTE', ...)` and `chunk('tRNS', ...)` (binary alpha: index 0 transparent only) before IDAT. Pin zlib `level` and `filter: 'none'` for determinism; add the unit test D-41 demands (same indices -> same bytes).
- Contract in doc comment: "The same pixels always give the same bytes." Keep it.

**Test shape:** there is no PNG test file; add `tests/cli/png.test.ts` in the style of `tests/engine/schema.test.ts` (plain `node:assert/strict`, top-level asserts, emoji banner `console.log('🧪 Checking ...\n')`).

---

### `apps/cli/sheet-hash.ts`, `scripts/manifest.ts` (D-30, D-42) (utility, batch)

**Analog:** themselves. Current `SheetHash` is `{ pixels, atlas, size }` and is already two separate hashes (`pixels` = RGBA, `atlas` = canonical JSON), so "report separately" is mostly output:

```typescript
if (before.pixels !== current[key].pixels || before.atlas !== current[key].atlas || before.size !== current[key].size) changed.push(key);
```

Change `diffSets` to return, for `changed`, which of the three differ, so `manifest check --expect atlas-only` can fail when any `pixels` hash differs. Keep the `for (const [title, list] of [['changed', changed], ['added', added], ['removed', removed]] as const)` print loop; add an `atlas-only` bucket.

`scripts/manifest.ts` option parsing is a hand loop `for (let i = 0; i < rest.length; i += 2)` with `fail(...)` exit 2 for usage errors. Add `--expect` and `--set pixel` following the same `if (option === '--set') ... else if (option === '--manifest')` chain, and exit codes 0 / 1 / 2 as documented in the file header.

`manifestSchema` lives in `packages/schema/src/files.ts` (lines 13-20) with `version: z.literal(1)` and a single top-level `platform`. D-42 makes `platform` per-set and bumps the version: use `z.union` of the two versions or a migration in the reader, and change `formatManifest` (hand-written, one sheet per line) in lockstep. The committed `tests/gate/exports-manifest.json` is never hand-edited (AGENTS.md: only CI produces it; loop is download artifact, copy, commit).

---

### `.github/workflows/ci.yml` modify (config, event-driven)

**Analog:** the `gate` job (lines 56-113) and the `result` aggregate. Copy conventions: actions pinned by commit SHA with a version comment, `node-version: 26`, `npm ci`, `npx playwright install --with-deps chromium`, manifest check with `sets=(--set synthetic=tests/fixtures/primitives/assets)` appended per set, upload corrected manifest `if: failure()`.

```yaml
  result:
    name: Types and tests
    if: always()
    needs: [test, gate]
    runs-on: ubuntu-latest
    steps:
      - run: test "${{ needs.test.result }}" = success && test "${{ needs.gate.result }}" = success
```

Add the macOS pixel job (`runs-on: macos-latest`, `manifest check --set pixel`), append it to `needs:` and to the `test ... = success &&` chain. AGENTS.md rule: a job named exactly `Types and tests` must still exist. The pixel set needs no Chromium (no `playwright install` on the mac job).

---

### `packages/schema/src/{lock,rule,finding,render}.ts` (model, transform)

**Analog:** `packages/schema/src/config.ts` (smallest, exact shape) and `files.ts`.

```typescript
import { z } from 'zod';
export const projectConfigSchema = z.strictObject({ ... }).partial();
export type ProjectConfig = z.infer<typeof projectConfigSchema>;
```

Conventions to copy:
- `z.strictObject` everywhere (unknown key = error), `const str = z.string(); const num = z.number();` aliases at the top (`files.ts` 10-11).
- A doc comment on each exported schema naming the file it validates.
- Re-export from `packages/schema/src/index.ts` with `export * from './lock.js';` (the index is 11 lines of `export *`).
- Callers use `parseJson(text, schema, sourceLabel)` -> `{ ok, value } | { ok: false, issues, lines }` and `validate(value, schema)`. Never `schema.parse`. Do not add a second validator (CONTEXT carry-forward).
- Role unions use `z.discriminatedUnion('role', [...])` (`atlas.ts` 348); the rule `tier` and `direction` fields can do the same.

**Name collision to avoid (D-01 warning, confirmed in code):** `files.ts` already exports `lockSchema` for the process lock of `npm run example` (`{ pid, startedAt, command }`). Name the new one `styleLockSchema` and the file `style-lock.ts` (not `lock.ts`); rename the plan's `packages/schema/src/lock.ts` accordingly. `tests/engine/schema.test.ts` imports `lockSchema` already.

**Test pattern:** `tests/engine/schema.test.ts` lines 18-40. Per schema: a valid document reads with any key order, an adjacent-case unknown key gives `schema.unknown-key` with a `did you mean` hint, a wrong type names expected and got, and no input throws (empty, `null`, array, half a document).

---

### `packages/schema/src/atlas.ts` + `packages/runtime/src/contract/*` (D-30 atlas-only PR)

**Analog:** itself. The schema header states the pairing: "`tests/runtime/contract.test.ts` checks the types these infer against the runtime's contract types, so a field added on one side and not the other fails the type check." So every new `meta` field (`lockHash`, `filter`, `scale` suggestion, `padding`, tile mask map) is added in both `packages/schema/src/atlas.ts` (`metaOf(...)`, line ~387) and `packages/runtime/src/contract/atlas.ts`, in the same PR.

Version bump: `packages/runtime/src/contract/version.ts` is one line:

```typescript
export const CONTRACT = 1;
```

Bump to 2 with the doc comment kept ("A sheet that says a newer one (`meta.data.contract`) is read with a warning"). Update `docs/guides/rig/04-atlas-contract.md` (the contract doc named in the runtime header). `readSheet` in `packages/runtime/src/read.ts` is what warns; extend `tests/engine/schema.test.ts` and `tests/runtime/` with a pixel atlas.

---

### `packages/pixel/src/*` (utility, transform)

**Analog:** `packages/core/src` for the conventions (it is the layer below; `pixel` imports only `core/random` and `core/color` per D-44 and RESEARCH).

- Seeded randomness only: `packages/core/src/random.ts` `createRng(seed: number | string)` (line 42) throws when the seed is missing; mulberry32-style `next()`. Pixel code takes an `Rng` parameter; never `Math.random`, never `Date`. Dither is Bayer or pattern (D-13), so mostly no rng.
- Color: `packages/core/src/color.ts` exports `parseColor(color): RGBA`, `alpha`, `lerpColor`. The pixel buffer stores palette indices in a `Uint8Array`; convert tokens to RGBA once through `parseColor`. OKLab (`oklab.ts`) is new; there is no OKLab in core (checked), so write it in `pixel/` and port from NoctAssetForge only if the diff map says so.
- Asset entry point: `packages/core/src/asset.ts` `defineAsset(definition: AssetDefinitionInput): AssetDefinition` (line 156) applies defaults (`format`, `background`, `scale`, `quality`). `definePixelAsset` and `definePixelTileSet` should return an `AssetDefinition`-compatible object so `sheets/*.ts` stay thin (`export { outlined as default } from '../../src/shapes';`, the fixture sheet pattern, enforced by layout rule 3 "thin").
- Packing: `packages/core/src/packer.ts` `packGrid`/`packCompact` (`RectItem`, `PlacedRect`, `PackResult`) are the plug-in point for padding and the tile mask map; extend options (`GridPackOptions`), do not fork the packer.
- Browser-safe: no `node:` imports in `packages/` (CONTEXT "Established Patterns"). Typed arrays only; cell size and state are pure arguments, no module-level caches (RESEARCH Pitfall 6).

**Layer test:** edit `tests/engine/boundary.test.ts` lines 114-139 (see below).

---

### `packages/pixel/src/checks/<rule>.ts` (A1 checks) (utility, transform)

**Analog:** `packages/rig/src/verify.ts` (`checkClip`, measures `boneDrift`, `loopGap`, `footSlide` and returns warnings) and the exact numbers in the atlas `clipMotion` schema:

```typescript
const clipMotion = z.strictObject({ boneDrift: num, footSlide: num.nullable(), lowestFoot: num, lowestJoint: num, loopGap: num, warnings: z.array(str) });
```

Mirror this: each check is a pure function `(sheet decoded as indexed buffers, lock) -> Finding[]`, one module per rule exporting `id`, `rules[]`, `run()` (RESEARCH structure). `Finding` is the strict schema `{ ruleId, sheet, cell/frame, x, y, measured, threshold, tier, fixHint }` (D-24). `loopGap` already exists as a measure of "loop closes"; the animation A1 checks (D-14) reuse its idea but in pixel space (frame N-1 to frame 0, pixel for pixel).

**Wiring:** `apps/cli/cli.ts` `check` (line 623) assembles `ok = projectErrors.length === 0 && layoutOk && lint.length === 0` and prints text or `printJson({...})`. Add findings the same way: `const findings = ...; const ok = ... && findings.filter(f => f.tier === 'A1' && !declared(f)).length === 0;` and a `findings: { ok, items }` key in the JSON object. The text path uses `pc.green` / `pc.red` (picocolors) and 2-space indented lines. D-22: export still writes the sheet and prints findings; only `check` and CI fail.

---

### `packages/pixel/src/review/*.ts` (J review images) (utility, transform)

**Analog:** `apps/cli/cli.ts` `contact` (line 1300) with `paintContactBand(out, outW, top, band, zoom, bg, gray)` (line 1261), which already paints zoomed bands and a `gray` flag. Reuse its band painting for gray, side by side and the filmstrip; flipped and silhouette are index-buffer transforms. Output through `encodePng(..., { filter: 'none' })` ("fast, for review images", per the `EncodeOptions` doc in `png.ts`). Keep the zoom integer.

---

### `packages/rig/src/pixel/*` (service, transform) PIX-04

**Analogs in the rig:** `packages/rig/src/pose.ts` `solvePose(skeleton, frame, drive): Pose` and `partFrame(origin, forward, upHint)` (the pose math stays; D-15 only changes part drawing); `packages/rig/src/gear-asset.ts` `defineGearAsset(o: GearAssetOptions): AssetDefinition` (line 41) is the pattern for D-20 (a pixel piece per angle goes through the same gear data, slots and sockets); `packages/rig/src/clips.ts` `defineClip`, `idle(skeleton, options)`, `locomotion(skeleton, gaitName)` are the generic clips that D-19 samples at few frames (key-pose sampling in `sampling.ts`, not at high fps).

Layer rule: `rig` imports `volume`, `draw`, `core` today; add `pixel` (`rig: ['rig', 'pixel', 'volume', 'draw', 'core']`). Keep `solvePose` untouched and consume its output; round joints relative to the parent (RESEARCH "Relative joint rounding", Pitfall 9) to avoid jitter.

**Presets** (`packages/rig/src/presets.ts`): `humanoid(scale = 1): SkeletonSpec`, `quadruped(scale)`, and clip builders `slash`, `bite`, `hit`, `death`, `jump`, `dodge`. The neutral mannequin templates (D-18) pair a `humanoid(...)` skeleton with part sprites for 16/32/48 and each facing.

---

### `tests/engine/boundary.test.ts` modify (test)

**Analog:** itself, lines 114-139. Edit points:

```typescript
type Layer = 'core' | 'draw' | 'volume' | 'rig';
const LAYERS: Layer[] = ['core', 'draw', 'volume', 'rig'];
const MAY_IMPORT: Record<Layer, Layer[]> = { core: ['core'], draw: ['draw', 'core'], volume: [...], rig: ['rig', 'volume', 'draw', 'core'] };
const VERDICTS: Array<[Layer, Layer, boolean]> = [ ['volume', 'draw', true], ... ['volume', 'rig', false] ];
```

Add `pixel` to `Layer`, `LAYERS`, `MAY_IMPORT` (`pixel: ['pixel', 'core']`, rig gains `'pixel'`), and VERDICTS rows (`['rig','pixel',true]`, `['pixel','core',true]`, `['pixel','draw',false]`, `['pixel','volume',false]`, `['pixel','rig',false]`, `['core','pixel',false]`, `['draw','pixel',false]`, `['volume','pixel',false]`). The self-test table runs before any file is scanned, so a wrong table fails first. Also add the "pixel imports only `core/random` and `core/color`" rule next to the existing "draw takes only the basics of core" rule in this file (search `random, noise, color`). Update `docs/ARCHITECTURE.md` and the package list in `scripts/generate-api-docs.ts` (entry `{ spec: '@diorama/rig', entry: resolve('packages/rig/src/index.ts'), groups: [{ filename: 'rig.md', title: ..., description: ..., select: ALL }] }` at line ~101; add one for `@diorama/pixel` then run `npm run docs:api` and commit `docs/api/`, never hand-edit it).

---

### `apps/cli/layout.ts` modify (rule 1) (utility, request-response)

**Analog:** itself, lines 151-168. The rule reads `ROOT_DIRS` / `ROOT_FILES` allow-lists:

```typescript
const allowed = entry.isDirectory() ? (ROOT_DIRS as readonly string[]).includes(entry.name) : (ROOT_FILES as readonly string[]).includes(entry.name);
...
error('root', what, `${what} is not allowed at the project root, which holds only src/, sheets/, assets/, review/, game/, STYLE.md, README.md, diorama.config.json and .gitignore: ${where}.`);
```

Add `style.lock.json` to `ROOT_FILES` and `.diorama` to `ROOT_DIRS`, and update the message list (the tests assert on message text; `tests/cli/layout.test.ts` has the `breaks(file, content, expected, why)` helper that writes one file, expects the failure and removes it: add the passing cases and a message test). Also validate the lock file where config is validated (lines 166-171):

```typescript
const parsed = parseJson(readFileSync(configPath, 'utf8'), projectConfigSchema, 'diorama.config.json');
if (!parsed.ok) for (const line of parsed.lines) error('config', 'diorama.config.json', line);
```

Copy that block for `style.lock.json` with `styleLockSchema` and rule id `'lock'`... use `'style-lock'` (the layout doc comment at line 23 lists rule ids; add it there). Note `.diorama/` must also be in the project's `.gitignore` template that `new-project` writes (see `newProject` at `apps/cli/cli.ts` 165) and is skipped by `hashAssets` already (entries starting with `.` are skipped, `sheet-hash.ts` line 99).

---

### `apps/cli/commands/*.ts` and `apps/cli/cli.ts` dispatch (controller, request-response)

**Analog:** `apps/cli/cli.ts`. Existing pattern for a command:

1. A function `function check(positionals: string[], flags: Record<string, string | true>): void` or `async function newProject(...)` (line 165). Resolve the project with `requireProject(positionals[0])` (line 122); fail with `fail(message, hint?)` (line 73).
2. `USAGE` map: first line is the usage line and also the option whitelist (`refuseUnknownOptions` parses `--([a-z][a-z-]*)` from line 1 of `USAGE[name]`), so list every flag on line 1: `'rules': 'npm run rules -- search <query> [--project <name>] [--json]\n  ...'`.
3. Dispatch: `case 'check': check(positionals, flags); break;` / `case 'example': run(example(positionals, flags)); break;` where `run = (task) => task.catch(err => fail(String(err?.message ?? err)))`.
4. `package.json` script `"scenery-test": "tsx apps/cli/cli.ts scenery-test"` for each new command name.
5. JSON output via `printJson(value)` (line 152) when `flags['json']`.

CONTEXT says new commands go in small modules, not into the 2110-line `cli.ts`: write `apps/cli/commands/<name>.ts` exporting `run<Name>(positionals, flags)` and one `case` + one `USAGE` entry in `cli.ts`. Each command module: strict schema for input (flags) and output (`--json`) from `@diorama/schema` so Phase 4 registers it as an operation (ROADMAP cross-phase note). `rules search` text and `--json` per D-23 (max 5 results).

**Inspect:** `inspect` at line 760 and `qualityOf(image: Decoded)` at line 1042 return `valueSpread`, `toneLevels`, `inkShare`, `accentShare`, `warnings`. They must keep working; add rule ids to their output later without renaming keys. `cli.ts` has its own private `decodePng` wrapper at line 752 (`function decodePng(buffer: Buffer): Decoded`): when color type 3 lands it must keep going through `apps/cli/png.ts`, not fork.

---

### `style.lock.json` migration, `theme.ts` (config, CRUD)

**Analogs:** `tests/fixtures/primitives/src/theme.ts` and `examples/soulkeeper/src/theme.ts`.

```typescript
import { ShapeStyle, StrokeStyle, alpha, lerpColor } from '@diorama/draw';
import { Camera, type VolumeStyle } from '@diorama/volume';

export const PALETTES = {
  ink: '#15131a',
  clothLit: '#8e9ab0',
  cloth: '#5a647a',
  clothDark: '#30364a',
  ...
};
```

The ramp structure already exists as flat names `<material>Lit`, `<material>`, `<material>Dark`. D-43: the migration keeps these legacy names so no code changes; the lock stores them as ramps (`cloth: [clothDark, cloth, clothLit]`) and `theme.ts` reads them back. Zero image change is proven by the gate (RESEARCH Pitfall 4: round-trip each hex byte-exact). The lock hash for the read-set (D-38) comes from which tokens the sheet's render touched; wrap `PALETTES` in a recording Proxy during render.

---

### `tests/fixtures/pixel/` and `pixel-bad/` (fixtures)

**Analog:** `tests/fixtures/primitives/`: `src/theme.ts`, `src/shapes.ts`, `src/space.ts`, `sheets/<kind>/<name>.ts`, ignored `assets/` via `tests/fixtures/primitives/.gitignore`. Sheets are one line: `export { outlined as default } from '../../src/shapes';` (thin rule 3). Layout is the standard project layout (src/, sheets/), no `package.json`. Add `style.lock.json` at each fixture root.

CI exports with `npm run export -- tests/fixtures/primitives` and passes `--set synthetic=tests/fixtures/primitives/assets`. Add `--set pixel=tests/fixtures/pixel/assets` (good, gated) and `--set pixel-bad=tests/fixtures/pixel-bad/assets` (bad fixtures: gated by hash, expected to fail `check`, so the `check` of that project must not run in CI; keep `expected-findings.json` and assert it in a `tests/cli` test). Remember `scripts/synthetic-assets.ts` is the generator pattern for fixtures; read it before adding sheets.

---

### `packages/phaser/src/loader.ts`, `sheets.ts` (D-31) (service, event-driven)

**Analog:** `addSheetTexture` (loader.ts 76-95):

```typescript
export function addSheetTexture(textures: Phaser.Textures.TextureManager, key: string, image: HTMLImageElement, plan: TexturePlan): Phaser.Textures.Texture | null {
  ...
  texture = textures.addImage(key, image);
  ...
  for (const cell of plan.frames) { const frame = texture.add(cell.name, cell.band, cell.x, cell.y, cell.width, cell.height); ... }
```

Add: if `atlas.meta.filter === 'nearest'` then `texture.setFilter(Phaser.Textures.FilterMode.NEAREST)` here, per texture, never global (a painted sheet in the same game stays smooth). `roundPixels` is per sprite and needs the camera, so set it where sprites are made in `sheets.ts`/`character.ts` (RESEARCH Pitfall 7: camera-gated and scale-gated; read the "Phaser per-texture nearest and per-sprite rounding" code example). `bandCanvas` already sets `context.imageSmoothingEnabled = false`, a precedent. Test: `tests/phaser/` (Chromium based) plus the demo scene in `packages/phaser/demo/`.

---

### `apps/viewer` (component, request-response) D-28, D-29, D-37

Read `apps/viewer/AGENTS.md` first (TanStack Router/Query, shadcn, nice-modal, `t()` everywhere).

- **New project dialog:** `apps/viewer/src/modals/new-modal.tsx`, `NiceModal.create(({ tab, project, subpath }: Props) => { const { t, number } = useT(); ...})` (line 108). Imports to reuse: `Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue` from `@/components/ui/select`, `Field, FieldGroup, FieldLabel, FieldDescription` from `@/components/ui/field`, `useCli` from `@/lib/mutations` (runs the CLI command as a job), `useModalDialog`. The existing genre list pattern is `apps/viewer/src/lib/genres.ts` (`GENRES`, `genreSizes`), the model for a direction picker and preset list: add `lib/directions.ts` instead of growing `new-modal.tsx`. The server runs the CLI through `apps/server/src/cli-args.ts` (read it before adding args for `new-project --direction`).
- **Nearest filtering (D-37):** today `pixelated` is applied unconditionally: `apps/viewer/src/styles/app.css:154` `@utility pixelated { image-rendering: pixelated; }`, used in `components/asset-thumb.tsx` (lines 21, 27), `trimmed-image.tsx`, `details/*`, `playground/scene.tsx`, `scenery/*`, `customize/preview-panel.tsx`. Replace with a class chosen from the atlas `meta.filter` (`'nearest'` -> `pixelated`, else none) in one helper (`lib/sheet-filter.ts`) and call it at each site; add integer zoom steps for pixel sheets only. Painted and 2.5D thumbnails become smooth, with no exported image change.
- **i18n:** every string via `t('key')`, key present in both `apps/viewer/src/i18n/en.ts` and `pt-BR.ts` (AGENTS.md rule; there is a type that fails when one is missing, run `npx tsc --noEmit -p apps/viewer`).
- **Preview route (D-29, D-45):** a Hono route in `apps/server/src/app.ts` serving `renderSheet` output behind the Phase 1 Host/Origin/token guard and the sandboxed workspace allowlist (must include `<project>/.diorama/cache/`). Model it on the existing sheet-image route in `app.ts`; read Phase 1 summaries 01-12/01-13 for the final guard shape, which did not exist at mapping time.

---

### `scripts/spike-rasterizer/` (frozen spike)

CONTEXT: one `RenderBackend` after Phase 2. Preferred: the spike imports the real interface or stays frozen and is not imported by anything under `apps/` or `packages/`. `.github/workflows/spike.yml` and `scripts/spike-rasterizer/package.json` (own `node_modules`) are separate; do not add the spike to the root workspace.

## Shared Patterns

### Strict schema, never throwing
**Source:** `packages/schema/src/issues.ts` (`validate`, `parseJson`, `formatIssues`, `SchemaCode`); usage in `scripts/manifest.ts` and `apps/cli/export.ts`
**Apply to:** style lock, rules, findings, every new command's input/output, cache entries.
```typescript
const read = parseJson(readFileSync(manifestFile, 'utf8'), manifestSchema, manifestFile);
if (!read.ok) fail(`${manifestFile} is not a version 1 manifest:\n${read.lines.join('\n')}`);
committed = read.value;
```
The returned value is the document as read (key order kept), which matters when hashing or rewriting.

### Canonical hashing
**Source:** `apps/cli/sheet-hash.ts` `canonicalJson`, `sha256`, `hashPixels`
**Apply to:** cache keys, `lockHash` (D-38), rules index currency test. Sorted keys by code unit, no whitespace, `-0` as `0`, `undefined` dropped. Hash decoded RGBA with size prefix (`${w}x${h}:`).

### Atomic writes
**Source:** `scripts/manifest.ts` `writeAtomic` (write `<file>.tmp`, rename, clean up on failure)
**Apply to:** cache entries, `style.lock.json` writes, generated `rules/index.json`. Apps that write inside a project go through the server's sandboxed workspace (Phase 1).

### CLI errors and exit codes
**Source:** `scripts/manifest.ts` `fail()` (exit 2 for usage/input), `apps/cli/cli.ts` `fail(message, hint?)` (line 73) and `process.exit(ok ? 0 : 1)` in `check`
**Apply to:** all new commands: 0 ok, 1 findings, 2 usage or input error.

### Determinism
**Source:** `packages/core/src/random.ts` `createRng(seed)`; `apps/cli/lint.ts` (the `check` lint: "deterministic (no Math.random, Date or raw colors outside src/theme.ts)")
**Apply to:** all of `packages/pixel` and `packages/rig/src/pixel`. Note the lint says raw colors only in `src/theme.ts`; with the lock (LOCK-02) update `apps/cli/lint.ts` so tokens read from the lock count as origin and raw hex anywhere else still fails. Read `lint.ts` before PR 3a.

### Test style
**Source:** `tests/engine/schema.test.ts`, `tests/engine/boundary.test.ts`, `tests/cli/layout.test.ts`; runner `tests/run.ts`
**Apply to:** every new test. Each `*.test.ts` is its own process run from the repo root by `tsx tests/run.ts`, in suites `engine | docs | runtime | server | viewer | phaser | cli` (a test file outside a suite folder is reported as an error: put pixel unit tests in `tests/engine/`, command and export tests in `tests/cli/`). Style: file header comment saying what rule it proves, `import assert from 'node:assert/strict'`, `console.log('🧪 Checking ...\n')`, top-level asserts with messages that name the input, helper such as `failed(text)` or `breaks(file, content, expected, why)` that writes, asserts and cleans up in `finally`. Projects created by tests use `zz-<topic>-${Date.now()}` names under `projects/` and remove them. No test framework dependency (RESEARCH "Validation Architecture" confirms plain `tsx`).

### Generic naming
**Source:** AGENTS.md "Diorama is for any kind of 2.5D game"
**Apply to:** presets, rule text, docs: size presets by measure (16/32/48), never by genre; docs and skills never name the sample (`tests/docs` fails on it). Rule files cite sources in Diorama's own words (D-36).

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `rules/<ID>.json` + MiniSearch artifact | data/config | batch | No knowledge base or search index exists. Take the schema approach from `@diorama/schema`, the "committed generated artifact + test proves it is current" approach from `tests/gate/exports-manifest.json` and `docs/api/` (`npm run docs:api`), and the MiniSearch API from RESEARCH "MiniSearch round trip". |
| `apps/cli/render/cache.ts` (two-level LRU, size cap) | service | file-I/O | No content-addressed cache exists. `apps/cli/trash.ts` is the nearest file-layout precedent (a hidden folder inside a project with ids); eviction is new code. Follow RESEARCH "Cache entry check (two-level)". |
| `packages/pixel/src/oklab.ts`, `autotile.ts` (blob 47, Wang 16) | utility | transform | Nothing in `packages/core/src/color.ts` or `packages/volume/src/floor-tile.ts` (a floor tile grid, not an autotiler). Use RESEARCH "Blob 47 reduction (verified count)" and the NoctAssetForge port source named in the diff map. |

## Reminders for the planner (seen while mapping)

1. `lockSchema` already exists in `@diorama/schema` for the example process lock; name the new one `styleLockSchema` in `style-lock.ts`.
2. `apps/cli/cli.ts` keeps a private `decodePng` at line 752; when color type 3 lands, route it through `apps/cli/png.ts` so `inspect` and `contact` can read indexed sheets.
3. `hashAssets` skips dot-entries; `.diorama/cache/` is safe from the gate, but the `Image gate` job exports `tests/fixtures/primitives` in place, so a cache folder created there must be gitignored (`tests/fixtures/primitives/.gitignore` pattern).
4. The `gate` job's "does this change reach the sample" regex covers `packages|apps|examples|core|tools|server`: new directories such as `rules/` or `tests/fixtures/pixel*` do not trigger the sample export; no change is needed, but a rules-only PR does not run it.
5. The manifest `version` bump (D-42) must be read by both `scripts/manifest.ts` and the `manifestSchema` in `files.ts`; keep the old shape readable for one PR so the corrected manifest from CI can be committed.
6. Phase 1 may have landed after this mapping (01-12, 01-13 for the server guard and workspace, and 01-11 for the spike `RenderBackend`). Re-grep symbols named here before editing.

## Metadata

**Analog search scope:** `apps/cli`, `apps/viewer/src`, `packages/{core,schema,rig,runtime,phaser}/src`, `scripts/`, `tests/{engine,cli,fixtures}`, `.github/workflows/ci.yml`, `package.json` scripts
**Files read in full or in targeted ranges:** about 25 (large files `cli.ts`, `export.ts`, `atlas.ts`, `loader.ts` read by grep-located ranges)
**Not read (for the planner or executor):** `apps/cli/lint.ts`, `apps/server/src/{app,cli-args}.ts`, `packages/rig/src/{verify,character}.ts` bodies, `packages/draw/src/ops`, `scripts/synthetic-assets.ts`, `packages/phaser/demo/`, NoctAssetForge sources (outside the repo)
**Pattern extraction date:** 2026-12-10
