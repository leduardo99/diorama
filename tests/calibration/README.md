# Calibration art

The real art that calibrates the heuristic checks (D-06) and serves the side-by-side review images (D-27). A check is measured on art an honest artist would ship, to count its false positives; the flawed examples come from the synthetic sets.

## Layout

```text
tests/calibration/
  LICENCES.md                      one section per pack: author, page, licence, where it was verified
  volume/
    real/
      labels.json                  one item per image (validated by calibrationLabelsSchema)
      <pack>-<name>.png            the images, in one flat folder
```

Diorama makes 2.5D assets only, so there is one direction folder, `volume/`. Its two finishes, `volume` (forms shaded from the light) and `cutout` (flat inked pieces), are told apart by each item's `finish`, never by a folder.

## What an item says

Each item of `labels.json` has `file`, `label` (`good`, or `bad` with a `defect`), `finish`, `source` (the page the pack came from), `author`, `licence`, `pack` and `use` (`calibration`, `reference`, or both). The schema is `calibrationLabelsSchema` in `@diorama/schema`.

## Rules

- Only art with a content licence of `CC0-1.0` or `public-domain` is stored, and the test refuses anything else. The licence is verified on the author's own page and in the pack's licence file, and written in `LICENCES.md`.
- Art from a commercial game is never stored, never linked and never attached to a pull request, whatever the game. A game's art is a bar to compare against by eye on your own machine, not data.
- Each image is at most 512 KB and 2048 px on a side, and carries no metadata chunks.
- Every image in a `real/` folder is listed in its `labels.json` once, and every listed image exists.
- The labels are the maintainer's: a label is approved by the maintainer before it is committed.

## Status

The real set holds 22 images, all labelled `good` and approved by the maintainer on 2026-12-14: 14 with the `volume` finish and 8 with the `cutout` finish, from five CC0 packs by Kenney. No real art labelled `bad` exists here: CC0 art that is clearly flawed is rare, so the `bad` examples come from the synthetic sets.

What the set does not cover: the dark outline, rim light and ink-colour register of the references the project judges against. No permitted art in that register was found, so those checks rely on the synthetic sets.
