# Diorama commands

Run commands from the repository root. `npm run <command> -- --help` prints the options of one command, and `npm run export -- --help` those of the exporter. Use `npm run --silent` whenever you need to parse the output, because npm otherwise prints its own banner on stdout. With `--json`, stdout holds only the JSON and the human log goes to stderr: parse stdout alone (do not merge the streams with `2>&1`). Commands that create files refuse to overwrite anything, unless the command has `--force`.

## Start a project and make assets

| Task | Command |
| :--- | :--- |
| Create a project | `npm run new-project -- <project> [--style] [--genre <preset>] [--character <height>]`. Creates `projects/<project>/` with `src/theme.ts`, an empty `sheets/` and a `.gitignore` for `review/`. `--style` adds `STYLE.md`, only when the project is created (to add it later, copy `templates/optional/STYLE.md`). `--genre` adds `src/space.ts`, the space profile: a preset of proportions (cell against character, wall, door and fence heights, wall placement), `jrpg`, `action-rpg`, `tactics`, `farm-sim` or `dungeon-crawler`; the table in [volume guide 04](../../../../docs/guides/volume/04-scenery-kits.md#1-the-space-profile) says what each sets. `--character` is the character height in world units (default 80). |
| Create a prop or any one-off volume asset | `npm run new-asset -- <project> <subpath> --engine volume [--size 128x128] [--frames N] [--fps N] [--directions N (default 8)]`. Writes the drawing in `src/<subpath>.ts` and the sheet `sheets/<subpath>.ts`; `<subpath>` is kebab-case. |
| Create a character clip | `npm run new-asset -- <project> <character-folder>/<clip> --engine rig [--skeleton humanoid\|quadruped] [--clip walk\|run\|idle\|attack\|hit\|death] [--size WxH] [--frames N] [--directions N]`. The first clip creates `src/<character-folder>/character.ts`; every clip gets `sheets/<character-folder>/<clip>.ts`; `--skeleton`, `--size`, `--frames` and `--directions` apply to the first clip only. |
| Start a kit | `npm run new-kit -- <project> scenery\|gear\|vfx\|items [--force]`. Writes `src/<kit>/catalog.ts`, `index.ts` and a first piece in a family file, drawn with the theme's `VOLUMES` and sized by `src/space.ts` when the project has one (a crate prop, a helm on a mannequin character, a spark burst, a gem with two rarity tiers). Refuses to overwrite a kit unless `--force`. See `diorama-kits`. |

## Check, export, look

| Task | Command |
| :--- | :--- |
| Check one project | `npm run check -- <project> [--strict] [--json]`. The type check (`src/`, `sheets/` and `game/`), then the layout rules, then the determinism lint. `--strict` also fails on sheets without an export and assets without a sheet: the gate after an export. |
| Check the layout alone | `npm run layout -- <project> [--strict] [--json]` |
| Export official assets | `npm run export -- <project> [subpath...] [options]`. A `subpath` is a sheet under `sheets/`, without `.ts`, or a folder of them (`characters/hero/`); several can be given. The project's type check runs first and a type error stops the export; `--force` skips it for experiments. |
| Export only what changed | `npm run export -- <project> [subpath] --changed`. The sheets whose image is missing or older than the sheet or a local file it imports, however deep: the ones the viewer marks as stale. The engine packages (`packages/core`, `draw`, `volume` and `rig`) do not count: after changing them, export everything. A theme edit makes every sheet stale. |
| Export with a JSON summary | `npm run --silent export -- <project> [subpath] [options] --json` |
| Export a mockup (never overwrites official files) | `npm run export -- <project> <subpath> --mockup` |
| List projects and assets | `npm run list -- [project] [--json]` |
| Write, check or look at a project's style lock | `npm run style-lock -- init <project> --from-theme` writes `<project>/style.lock.json` from a theme that still holds its colors (it proves the lock rebuilds every value, and stops on a color that is not a token, with its line); `npm run style-lock -- migrate <project>` validates the lock and rewrites it in canonical form; `npm run style-lock -- show <project> [--json]` says what it holds. The theme builds `PALETTES` from the lock with `tokensOf(lock)`. |
| Start a pixel project, or import a palette | `npm run new-project -- <project> --direction pixel [--preset pixel-16\|pixel-32\|pixel-48] [--palette <file>]` writes the preset as `style.lock.json` and no `src/theme.ts`; `--palette` is a `.hex`, `.gpl` or PNG of swatches, or `pico-8`. `npm run palette -- import <file> [--json]` prints the ramps it proposes (grays together, the rest by hue, each dark to light in OKLab) and what does not close, and writes nothing; with `--project <name> --write` it becomes that project's palette (`licence: "user-supplied"`), and it stops when code still reads a token it would remove. |
| Look up the rules, or see what the checks found | `npm run rules -- search <words> [--project <name>] [--json]` returns at most 5 rules that apply (scoped by the project's direction, character size and outline), each with its statement, its tier, the check that enforces it and a citation; `npm run rules -- show <id>` prints the why, the fix and every source. `npm run check -- <project>` runs the exact checks of the project's direction after the type, layout and determinism checks, and exits 1 on any open `A1` finding, each located by sheet, cell and pixel (PX-02 holds each cell to `pixel.cellColors` of the lock, or to `pixel.colors` when that is not set; PX-01 holds every opaque pixel to a color of the lock's palette; PX-03 holds every pixel to alpha 0 or 255; PX-04 holds the sheet to a whole-number scale with each art pixel one uniform block of it; PX-05 finds a lone pixel, PX-06 a double in a one pixel line, PX-10 a one pixel wide part sticking out too far, OL-01 an outline thicker than one pixel, OL-02 a selective outline that leans away from the light; CL-02 and CL-04 judge the lock itself once per project, a ramp that does not get lighter and two colors too close to tell apart, and are reported on `style.lock.json`); `npm run export` prints the same findings and still exits 0. `npm run check -- <project> --image <png> [--atlas <json>]` runs those checks alone on a PNG made outside Diorama, held to the project's style lock (the image's file name is the sheet; `--atlas` gives its cells and scale, otherwise it is one cell at the lock's `pixel.exportScale`, so a pre-scaled image needs its atlas), and exits 1 on an open finding. |
| Look at the render cache, or empty it | `npm run cache -- info <project> [--json]` says how many sheets `<project>/.diorama/cache/` holds and how much of its 512 MB cap they take; `npm run cache -- clear <project>` removes them all (the next export draws every sheet again). The cache is local state, never committed. |
| Measure a PNG, or a sheet of a project | `npm run inspect -- <file.png> [--json]` reads a file as it is; `npm run inspect -- <project> <sheet> [--json]` (`<sheet>` is its path under `sheets/`, e.g. `props/crate`) draws the sheet the way the export does, or takes it from the render cache, so it always judges the current code |
| Review sheet of a strip or direction sheet | `npm run contact -- <file.png> or <project> <sheet> [--rows W,SW] [--frames 0-3] [--with <b.png>] [--gray] [--bg <hex>] [--zoom N] [--out <png>] [--json]`. `--bg` takes six hex digits: write `--bg 6e6a64` or quote it, `--bg "#6e6a64"`, because an unquoted `#` starts a shell comment. `--with` stacks a second sheet under the first for comparison. |
| Review images of any sheet, to be looked at (gray, silhouette, flipped, one-to-one, side-by-side, filmstrip, onion-skin) | `npm run review -- <project> <sheet> [--with <sheet>] [--kind <kind>] [--clip <name>] [--zoom N]`. Writes `<project>/review/<sheet>.<kind>.png` from the render export writes; the image that passes 4096 px on a side is left out with its size. Each image serves a judgment rule (J-01 to J-07, `npm run rules -- show <id>`), which is looked at and never scored. |

Export options: `--grid` or `--compact` for a sheet, `--gap <px>`, `--cols <n>`, `--sheet-name <name>`, `--both`, `--no-json`, `--scale <n>`, `--format png|jpeg`, `--out-dir <path>`, `--force`, `--changed`, `--jobs <n>` (sheets rendered at once; the default is one per performance core, less one, and the files are the same with any number), `--no-cache` (draw every sheet, never reading or writing the render cache: a sheet whose code, engine, options and backend are unchanged is otherwise served from `<project>/.diorama/cache/` and nothing is drawn, the files being the same bytes), `--server <url>` (use this running dev server). Values can be written as `--gap 8` or `--gap=8`. Every command refuses an option it does not take (with the closest one it does, when a letter or two is off), so a typo never runs a different check than the one asked for; `npm run <command> -- --help` lists its options.

Mirroring: `--out-dir` or `outDir` in `<project>/diorama.config.json` copies official outputs to another folder. Mockups are never mirrored. The config file accepts only `outDir`, `scale`, `format`, `cols` and `gap`; `npm run check` and `npm run layout` report any other key as an error.

## Kits, scenes, outfits

| Task | Command |
| :--- | :--- |
| One sheet per scenery piece | `npm run scenery-items -- <project> [--force]`, from `src/scenery/catalog.ts` into `sheets/scenery/`; then export `scenery/` |
| One sheet per gear part | `npm run gear-items -- <project> [--force]`, from `src/gear/catalog.ts` into `sheets/gear/`; then export `gear/` |
| One sheet per effect | `npm run vfx-items -- <project> [--force]`, from `src/vfx/catalog.ts` into `sheets/vfx/`; then export `vfx/` |
| One sheet per item icon | `npm run item-icons -- <project> [--force]`, from `src/items/catalog.ts` into `sheets/icons/`; then export `icons/` |
| Test a scenery piece in every join | `npm run scenery-test -- <project> <piece> [--on <floor>\|none] [--field] [--out <png>] [--keep]` |
| Turn a saved scene into source | `npm run new-scene -- <project> <name> --scene <file.json> [--force]`, writes `src/scenes/<name>.ts` and `sheets/scenes/<name>.ts` |
| Turn a saved outfit into a character | `npm run new-outfit-character -- <project> <name> --from <character> --outfit <file.json> [--force]`, writes `src/characters/<name>/` and the sheets of the clips it can use |

## The viewer, a game, the sample

| Task | Command |
| :--- | :--- |
| Open the viewer | `npm run view` (port 5173) |
| Serve a project's own game | `npm run game -- <project> [--port N]`; see `diorama-game` |
| Bring the sample in as a project | `npm run example [-- <sample>] [--force] [--no-export] [--changed] [--jobs N]`. Copies it from `examples/` to `projects/` and exports it; run again, it keeps your copy and exports what changed. |
| Check the environment | `npm run doctor` |

Repository work (changing Diorama itself, see [AGENTS.md](../../../../AGENTS.md)): `npm run docs:api` regenerates `docs/api/` after changing exported symbols in `packages/`, `npm test` runs every test suite (`npm run test:docs` one of them), and `npm run export:sample`, `npm run check:sample` and `npm run compare-exports` are the export proof.
