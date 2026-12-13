<!-- One topic per pull request. See AGENTS.md for the workflow and the checks. -->

## What and why

Closes #

## Checks I ran

- [ ] `npx tsc --noEmit -p .` and `npx tsc --noEmit -p apps/viewer`
- [ ] `npm test`
- [ ] Image gate, if this touches `packages/`, the exporter or the sample project in `examples/`: `Image gate` passes in CI, and any image that changes on purpose is declared by committing the corrected `tests/gate/exports-manifest.json` (push, let CI fail, `gh run download <run id> -n exports-manifest`, copy, commit, push); the description says which sheets change and why
- [ ] Viewer changes seen in `npm run view`, in English and Portuguese (screenshots below)
- [ ] `npm run docs:api` committed, if a public API or its doc comments changed
- [ ] Tests and docs updated with the code

## Screenshots

## Written with an agent?

<!-- Say which, and keep a Co-Authored-By line in the commits. Review what it wrote before asking for review. -->
