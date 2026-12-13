/**
 * How the viewer filters a sheet when it shows it scaled. The sheet's atlas decides (`meta.filter`, `meta.displayScale`, carried by
 * the catalog as `AtlasInfo.filter` and `displayScale`): a pixel sheet is shown with hard edges and at whole-number zooms, a painted
 * or 2.5D sheet is shown smooth. Nothing here assumes a sheet is pixel art, so no component puts a fixed `pixelated` class on an image.
 *
 * Pure: it imports no React and no other module of the viewer, so the rules are tested in node (`tests/viewer/sheet-filter.test.ts`).
 */

/** What carries the sampling of a sheet: an atlas's `meta`, or the catalog's `AtlasInfo`. Anything but `nearest` is smooth. */
export interface FilterMeta {
  filter?: string | null;
  displayScale?: number | null;
}

/** The utility of `styles/app.css` that scales with hard edges (`image-rendering: pixelated`). */
const HARD_EDGES = 'pixelated';

const isNearest = (meta: FilterMeta | null | undefined): boolean => meta?.filter === 'nearest';

/** The class an image or canvas that shows this sheet takes: the hard-edge utility for `nearest`, nothing for anything else. */
export function filterClass(meta: FilterMeta | null | undefined): string {
  return isNearest(meta) ? HARD_EDGES : '';
}

/** What a canvas that draws this sheet sets as `imageSmoothingEnabled`: off for `nearest`, on for anything else. */
export function smoothingOf(meta: FilterMeta | null | undefined): boolean {
  return !isNearest(meta);
}

/** The CSS `image-rendering` of a sheet used as a background image, where a class cannot be set. */
export function renderingOf(meta: FilterMeta | null | undefined): 'pixelated' | 'auto' {
  return isNearest(meta) ? 'pixelated' : 'auto';
}

/**
 * The whole-number zoom to show a sheet at in `available` pixels when the image is `size` pixels across: the scale it is meant to
 * be shown at (`displayScale`) when that fits, else the largest whole number that does, and never below 1 (a sheet larger than the
 * room scrolls). A sheet with no scale takes the largest that fits. A fraction, zero or NaN in the atlas is no scale.
 */
export function integerZoom(meta: FilterMeta | null | undefined, available: number, size: number): number {
  const wanted = meta?.displayScale;
  const cap = typeof wanted === 'number' && Number.isFinite(wanted) && wanted >= 1 ? Math.floor(wanted) : wanted === undefined || wanted === null || Number.isNaN(wanted) ? Infinity : 1;
  const fits = size > 0 && Number.isFinite(available) ? Math.floor(available / size) : Number.isFinite(available) && available > 0 ? Infinity : 1;
  return Math.max(1, Math.min(cap, fits));
}

/**
 * The look of a project's live renders: they draw the engine in the browser, with no sheet to say how, so they take what the
 * project's exports say. The first sheet that declares `nearest` speaks for the project (a project is pixel art or it is not); one
 * with no exports yet, or none that declare it, is shown smooth.
 */
export function projectDisplay(assets: ReadonlyArray<{ atlasInfo?: FilterMeta | null }>): { filter: 'nearest' | null; displayScale: number | null } {
  const pixel = assets.find((asset) => isNearest(asset.atlasInfo));
  return pixel ? { filter: 'nearest', displayScale: pixel.atlasInfo?.displayScale ?? null } : { filter: null, displayScale: null };
}
