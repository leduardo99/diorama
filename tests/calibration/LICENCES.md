# Licences of the calibration art

Every image under `tests/calibration/*/real/` comes from a pack listed here. A pack is stored only when its content licence is `CC0-1.0` or `public-domain`, verified in two places: the author's page where the pack is published, and the licence file inside the pack. The test `tests/engine/calibration-labels.test.ts` fails when an item names a pack that has no section below.

Images are copied without metadata: only the chunks a decoder needs (`IHDR`, `PLTE`, `tRNS`, `IDAT`, `IEND`) are kept.

## Isometric Buildings #1

- Author: Kenney (Kenney Vleugels, www.kenney.nl)
- Page: https://opengameart.org/content/isometric-buildings-1
- Licence: CC0-1.0 (Creative Commons Zero)
- Verified on the author's page: the page, published by the author's account "Kenney", lists the licence as CC0 (2026-12-14).
- Verified in the pack: `License.txt` of `Isometric Buildings.zip` reads "License (Creative Commons Zero, CC0) http://creativecommons.org/publicdomain/zero/1.0/" (2026-12-14).
- Images used: `kenney-isometric-buildings-124.png`, the file `PNG/buildingTiles_124.png` of the pack.
