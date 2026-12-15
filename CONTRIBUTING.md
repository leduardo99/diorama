# Contributing to Diorama

Thanks for helping. Diorama is small and young, so every issue, idea and pull request counts.

Working with a coding agent (Claude Code, Codex, Cursor or another)? [AGENTS.md](AGENTS.md) is the workflow it follows here, step by step, with the checks for each kind of change. The rules below are the same, in short.

## Where things are decided

- **Roadmap:** the [Diorama roadmap](https://github.com/users/leduardo99/projects/1) board shows what is next, what is in progress and the ideas waiting for a decision.
- **Ideas and questions:** [Discussions](https://github.com/leduardo99/diorama/discussions). An idea that the maintainer picks up becomes an issue on the board.
- **Bugs:** an issue with what you ran, what you expected and what you got (a screenshot or the sheet helps).
- **First contribution:** look for the [good first issue](https://github.com/leduardo99/diorama/labels/good%20first%20issue) label.

## Set up

```bash
npm install
npm run doctor
npm test
```

`npm install` downloads no browser: the first command that draws a sheet (an export, or `npm test`) fetches Chromium once, about 300 MB, with one line saying so. `npx playwright install chromium` does it ahead of time, which CI does; where the `CI` variable is set Diorama does not download it and stops with that command.

`npm run example` copies the sample project from `examples/` to `projects/` and exports it there, so the viewer (`npm run view`), which shows only the projects of `projects/`, has something to show; with no project at all, the viewer's "Try the sample" runs it. Run it again and it keeps your copy and exports only the sheets whose code changed; `--force` replaces the copy, after moving it to the viewer's trash. The sample itself, the one you change when you work on it, stays in `examples/`, and two commands reach it without naming it: `npm run export:sample` and `npm run check:sample`.

## Rules that keep the project healthy

- **Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first.** Every folder has one job, and `npm run check -- <project>` enforces the project layout.
- **Generations must not change by accident.** A change to the engine, the exporter or the sample must leave the exported images pixel-identical, unless changing them is the point. CI checks it: the `Image gate` job exports the synthetic fixtures (and the sample, when the change touches code or the workflow) and compares every sheet with the committed `tests/gate/exports-manifest.json`. The committed manifest diff is how you declare an intended change, and the only way: push, let `Image gate` fail, download the corrected manifest with `gh run download <run id> -n exports-manifest`, copy it to `tests/gate/exports-manifest.json`, commit it and push again. A Mac cannot produce the hashes (Chromium draws differently per platform), so the manifest always comes from CI on linux-x64. `npm run export:sample` with `npm run compare-exports -- --save` and `npm run compare-exports` stays as a quick local check; use a full export for it, not `--changed`. A change to the exporter itself must keep the files identical byte for byte, since the viewer and users compare them.
- **Tests and docs move with the code.** `npm test` must pass; a new feature comes with its test and with the guide or skill that explains it. Snippets in guides compile (`npm run test:docs`).
- **The viewer is bilingual.** Every interface string goes through `t()` with its key in both `apps/viewer/src/i18n/en.ts` and `pt-BR.ts`.
- **Determinism.** Assets use the seeded random (`createRng`) and theme tokens, never `Math.random`, dates or raw colors.

## Pull requests

- One topic per pull request, with a short description of what changed and how you checked it. The pull request template lists the checks.
- Start from an issue. If there is none, open one with the task template, so the change has a "done when" first.
- Reference the issue (`Closes #12`).
- `main` is protected: every change lands through a pull request, and a pull request merges only when CI passes.
  - CI (`.github/workflows/ci.yml`) runs both type checks, `npm test` and the image gate on every pull request.
  - Run `npm test` before you push.
  - The sample's export is part of CI when the change can touch images (see the image gate above). If you change images on purpose, commit the corrected `tests/gate/exports-manifest.json` from the CI artifact `exports-manifest`.
- Pull requests are squash-merged, with a subject in the repository's style.
- Contributions written with AI coding agents are welcome: Diorama is built that way. Review what the agent wrote, run the checks, and say so in the description (a `Co-Authored-By` line is a good way).

By contributing you agree that your work is released under the [MIT license](LICENSE).
