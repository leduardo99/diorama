# Working on Diorama with a coding agent

Diorama makes 2.5D game assets as code: AI coding agents write TypeScript, and the engine renders characters, scenery, effects, item icons and HUD pieces as sprite sheets that any kind of 2.5D game can load. This file says how to work in this repository, for agents and for the people who drive them. [CONTRIBUTING.md](CONTRIBUTING.md) has the same rules for humans.

## Two kinds of work

- **Making assets in a project** (`projects/<name>/`, yours, not versioned). Follow the skills in [.agents/skills/](.agents/skills/): plain Markdown that you read by path, because no agent loads them by itself. Start with `diorama-setup` (the environment) and `diorama` (the workflow), then `diorama-style` for a new project's look, `diorama-volume`, `diorama-rig` or `diorama-kits` for the asset at hand, `diorama-review` to check it and `diorama-game` to play it. Check your work with `npm run check -- <project>`, `npm run inspect` and contact sheets. Never create assets in `examples/`. Nothing here goes through a pull request.
- **Changing Diorama itself**: the engine and the players of its files (`packages/`), the commands and the exporter (`apps/cli`), the API (`apps/server`), the viewer (`apps/viewer`), the sample project (`examples/`), the docs. Use the workflow below.

## Read before you write

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): what every folder is for, the dependency rules and the project layout rules. The tests enforce them.
- The guide or README of the area you touch: [docs/guides/](docs/guides/README.md), [packages/draw/README.md](packages/draw/README.md), [packages/runtime/README.md](packages/runtime/README.md), [packages/phaser/README.md](packages/phaser/README.md), and for the viewer [apps/viewer/AGENTS.md](apps/viewer/AGENTS.md), which has its own conventions.
- The issue you are working on, with its comments.

## The workflow

1. **Start from an issue.** Pick one from the [roadmap board](https://github.com/users/leduardo99/projects/1) (the Next column, or the [good first issue](https://github.com/leduardo99/diorama/labels/good%20first%20issue) label) and say in a comment that you are taking it. If there is no issue, open one with the task template, so the change has a "Done when" before code exists.
2. **Work in your own worktree, on a branch from `main`.** Several agents and people often share one clone, so never switch branches or leave changes in the main checkout: someone else is working there.
   - Name the branch `<type>/<topic>`, where type is `feat`, `fix`, `docs`, `perf`, `refactor`, `test` or `chore` (for example `fix/inspector-data-values`).
   - Create a worktree beside the clone: `git fetch origin && git worktree add ../diorama-<topic> -b <type>/<topic> origin/main`, then work and run every command inside it.
   - Give the worktree its own dependencies with `npm ci`. A symlink to the clone's `node_modules` shares Vite's cache (`node_modules/.vite`), and two dev servers then rewrite each other's cache.
   - Use your own port for any dev server (`npx vite --port <free port> --strictPort`), never 5173, which the user's viewer uses.
   - When the pull request is merged, remove the worktree with `git worktree remove ../diorama-<topic>`.
   - Never commit to `main`: it is protected.
3. **Change one thing.**
   - Keep the change to the issue.
   - Tests and docs move with the code, and snippets in guides must compile.
   - Every viewer string goes through `t()` with its key in both `en.ts` and `pt-BR.ts`.
   - Assets stay deterministic: `createRng`, theme tokens, no `Math.random`, no clock.
   - Match the style of the code around you.
4. **Run the checks for what you touched**, and keep their output for the pull request:

   | You touched | Run |
   | :--- | :--- |
   | Anything | `npx tsc --noEmit -p .`, `npx tsc --noEmit -p apps/viewer`, `npm test` |
   | `packages/`, `apps/cli/export.ts`, the runner, or the sample project in `examples/` | The image gate below |
   | The sample's files | `npm run check:sample`, after `npm run export:sample` |
   | The viewer's interface | Look at it in `npm run view`, in English and Portuguese, and put screenshots in the pull request |
   | `packages/phaser` | `npm run test:phaser`, and the test bench at `/packages/phaser/demo/` |
   | A public API or its doc comments | `npm run docs:api`, and commit the regenerated `docs/api/` |
   | Docs | `npm run test:docs` (links, paths, snippets, script names, and that skills and guides do not name the sample) |

   **The image gate.** A change must not alter generated images unless that is its point, and CI enforces it. The `Image gate` job, part of the required `Types and tests` check, exports the synthetic fixtures (`tests/fixtures/primitives`) and the pixel fixtures (`tests/fixtures/pixel`) on every pull request, and the sample too when the change touches `packages/`, `apps/`, `examples/`, `package.json`, `package-lock.json` or `.github/workflows/`. It hashes every sheet and compares the hashes with the committed `tests/gate/exports-manifest.json`. When they differ, the job fails and lists the changed, added and removed sheets of each set.
   - **The committed manifest diff is the only declaration of an intended image change.** CI never accepts a change by itself: no job commits or updates the manifest, so a changed image reaches `main` only through a manifest diff that you committed and a reviewer saw. Say in the pull request which sheets change and why.
   - **A Mac cannot produce the hashes.** Chromium draws slightly differently on each platform, so the manifest is made on linux-x64 and only CI makes it; checking a Chromium-rendered set on another platform exits 2 instead of listing differences that are only the platform. The exception is the pixel set, which is drawn with no browser and recorded as platform `any`: the `Pixel sheets on macOS` job, part of `Types and tests`, checks the same hashes on a Mac, and so can you (`npm run export -- tests/fixtures/pixel`, then `npx tsx scripts/manifest.ts check --set pixel=tests/fixtures/pixel/assets --manifest tests/gate/exports-manifest.json --out <a file outside the repository>`). The loop, to declare an intended change:
     1. Push the branch and let `Image gate` fail.
     2. Download the corrected manifest: `gh run download <run id> -n exports-manifest`.
     3. Copy it to `tests/gate/exports-manifest.json` and commit it.
     4. Push again. `Image gate` passes when the manifest matches the export.
   - An atlas-only change (an atlas field added, no image touched) is proven with `npx tsx scripts/manifest.ts diff <committed> <downloaded> --expect atlas-only`: it exits 0 only when no sheet's pixels or size changed and no sheet was added or removed, and prints each changed sheet with its kind (`atlas`, `pixels` or `both`). Put its output in the pull request.
   - `npm run manifest -- write` and `check` are the tool behind the job. `npm run export:sample`, then `npm run compare-exports -- --save` before and `npm run compare-exports` after, stays as a quick local check on your own machine, not as the proof.

   Export the sample itself in full for that local check, not `--changed`: an engine change makes no sheet look out of date. `npm run example` is not a check: it copies the sample into `projects/` (the viewer shows `projects/` only) and, when that copy is there, exports it with `--changed`. While you work, `npm run export -- <project> --changed` re-exports only what your edits touched.
5. **Open a pull request** with the template:
   - what changed and why, with `Closes #<issue>`;
   - the checks you ran and their result;
   - screenshots for interface changes;
   - whether an agent wrote it. A `Co-Authored-By:` line naming the agent is the usual way.
6. **CI** (`.github/workflows/ci.yml`) runs both type checks, every test suite and the image gate. Branch protection requires the check named `Types and tests`: if you change the workflow (a matrix, a new job), keep a job with exactly that name that passes only when everything passes, or the pull request can never merge. A pull request merges only when CI passes and its branch is up to date with `main`. The maintainer reviews it, sometimes with a review agent, and squash-merges it with a subject in the repository's style.

## Rules that do not bend

- No direct pushes to `main`, no force pushes, no rewriting shared history.
- Generated images do not change by accident: see the image gate above.
- Never edit what a command writes:
  - `docs/api/` comes from `npm run docs:api`;
  - generated sheets come from `gear-items`, `scenery-items`, `vfx-items` and `item-icons`;
  - `assets/` comes from the export.
- Diorama is for any kind of 2.5D game. Name engine features as generic capabilities, never as one genre's feature. The sample is one example of what Diorama makes, not the limit of it and not teaching material: skills and guides state rules and show short neutral snippets, and never point an agent at the sample (`tests/docs` fails when they name it).
- No secrets, tokens or personal data in code, tests, commits or issues.

## For the agent

- Verify before you claim. Say what you ran and what it printed, and what you could not check.
- When something is ambiguous, ask in the issue rather than guess wide.
- Stay in scope. A problem you find on the way becomes a new issue, not part of this pull request.
