# Phase 2: Pixel Art End to End - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-10
**Phase:** 02-pixel-art-end-to-end
**Areas discussed:** Style lock and migration, How the agent draws pixel art, Pixel character on the rig, Rules checks and viewer, PR order, NoctAssetForge port, Pixel in the game, Render cache, Atlas and the gate

The discussion ran in Portuguese (pt-BR); options are summarized here in English.

---

## Style lock and migration

| Question | Options | Selected |
|---|---|---|
| Source of truth | `style.lock.json` (theme.ts reads typed tokens) / `defineStyleLock` in TS / theme.ts + derived lock | Free text: "style.lock.json or YAML, pick the best". Claude chose JSON (schemas read JSON, canonical hash, no YAML dependency; reasons in a `reason` field) |
| LOCK-02 for painted and 2.5D | Origin in tokens / every pixel in the palette / pixel mode only | Origin in tokens |
| Pixel presets | A few neutral presets / known public palettes (Lospec) / one base preset | Free text: options 1 and 2, plus the user's own palette |
| Ramps from the user's palette | Proposed ramps + confirmation / user declares ramps / no ramps | Proposed ramps + confirmation |
| Asset leaving the lock | Per-asset override with reason / project level only / extra effects palette | Per-asset override with reason |
| Editing the lock | Named stable tokens / automatic re-snap | Named stable tokens |

## How the agent draws pixel art

| Question | Options | Selected |
|---|---|---|
| Export resolution | 1x native + nearest in atlas / lock scale baked in | 1x native + nearest in atlas |
| Authoring | Primitives + ASCII + rasterized vector / primitives and ASCII only / rasterized vector only | Primitives + ASCII + rasterized vector |
| Outline | Finishing pass from the lock / always by hand | Finishing pass from the lock |
| Shading | Helpers from the lock's light / ramp tokens only | Helpers from the lock's light |
| Tiles | Blob 47 + Wang 16 / Wang 16 + loose tiles / loose seamless tiles | Blob 47 + Wang 16 |
| Dither | Named bounded op / no dither in Phase 2 | Named bounded op |
| Animation of props and effects | Frame by frame with the current clock / static only + character | Free text: "needs to verify it is well made; option 1". Recorded as frame by frame plus A1 animation checks and J filmstrip/onion skin |

## Pixel character on the rig

| Question | Options | Selected |
|---|---|---|
| Parts on the skeleton | Per-angle parts + translation / rotate + snap / render large + pixelate | Per-angle parts + translation |
| Facings | Configurable, 4 default, 8 optional / always 8 / side view only | Configurable, 4 default |
| Who draws the parts | Base templates + customization / agent draws all | Base templates + customization |
| Clip timing | Rig clips with few frames and holds / same frames as 2.5D | Few frames and holds |
| Gear | Same data model, pixel parts / only socket items | Same data model, pixel parts |
| Angle step | Per part, default 45° / fixed 8 angles | Per part, default 45° |

## Rules, checks and viewer

| Question | Options | Selected |
|---|---|---|
| Rules in Phase 2 | Only what the phase uses, user reviews / whole base now / minimum measurable only | Only what the phase uses, user reviews |
| A1 failure | Export writes, check and CI fail / export refuses / only inspect fails | Export writes, check and CI fail |
| Viewer scope | New project + nearest + pixel preview / nearest only / also a lock panel | New project + nearest + pixel preview |
| Viewer images | `renderSheet` through the server / live in the browser | `renderSheet` through the server |
| Orphan pixels | Highlight tokens in the lock / per-asset coordinate list / PX-05 warns only | Highlight tokens in the lock |
| `rules search` output | Up to 5 short rules + ids / full rules | Up to 5 short rules + ids |
| Fixtures | Good + labelled bad / good only | Good + labelled bad |

## Extra areas

| Question | Options | Selected |
|---|---|---|
| PR order | Foundation → pixel visible early / rules first / Claude decides | Foundation → pixel visible early |
| Noct port precedence | Diorama by default, Noct where better / Noct prevails | Diorama by default, Noct where better |
| Runtime and Phaser | Apply automatically from the atlas / document only | Apply automatically from the atlas |
| Render cache | One local cache per project / global user cache | One local cache per project |
| Atlas fields vs the gate | One declared atlas-only change / lockHash outside the atlas | One declared atlas-only change |

## Claude's Discretion

- JSON over YAML for the style lock (user delegated the choice).
- `ArtDirection` interface shape, cache key encoding and size cap, indexed PNG encoder, diff-map format, how `theme.ts` reads the lock, the knowledge base location and file format, the exact list of rules.

## Deferred Ideas

- Lock editing panel in the viewer (Phase 5).
- Explicit logged `fix` command for exact rules.
- Pixel A2 heuristics, set-level checks, slop report (Phase 3).
- Brush engine port (Phase 3).
