import { useEffect, useState } from 'react';
import { parseJson, previewQueuedSchema } from '@diorama/schema';
import { jobs } from './server-events';
import type { AssetFileMeta, Job } from './types';

/**
 * Where every sheet image the viewer shows comes from (REND-01, D-29, D-45): the preview route of the local server
 * (`GET /__api/preview`, apps/server/src/preview.ts), which answers the image `renderSheet` stored in the project's render cache,
 * the one export writes and the checks read. Thumbnails, the Details window, the Playground and the trim reader all load through
 * `loadSheetImage` (or `useSheetImage`), so nothing draws a sheet from anywhere else.
 *
 * A sheet whose cache has no current image answers 202 with the export job it queued; the loader shows the exported file meanwhile
 * (what the viewer showed before the render cache, so a tile is never blank), waits for that job's `job.finished` event (the one
 * stream of the app, server-events.ts) and asks once more. It never asks a third time: a job that failed, or an answer that is
 * still not an image, ends at the exported file. A file with no sheet source (a group sheet, an image that was copied in) has no
 * render to ask for and keeps its export URL. The exported file is also what `asset-menu.tsx` opens in a tab: that is a file
 * action, not an image the viewer draws.
 */

/** The exported file of an asset, with its modification time so a new export is a new URL. */
const exportUrl = (asset: AssetFileMeta) => `${asset.url}?mtime=${asset.mtime}`;

/**
 * The URL an asset's sheet image is asked for: the preview route (with the modification times of the export and of the
 * sheet's code, so a change is a new URL), or the exported file when the asset has no sheet source.
 */
export function sheetSource(asset: AssetFileMeta, page = 0): string {
  if (!asset.sheet) return exportUrl(asset);
  const query = new URLSearchParams({ project: asset.project, sheet: asset.sheet });
  if (page > 0) query.set('page', String(page));
  query.set('v', `${asset.mtime}-${asset.sourceMtime ?? 0}`);
  return `/__api/preview?${query}`;
}

/** An image the viewer can draw: the decoded image and a URL for `<img>` and CSS backgrounds that holds the same bytes. */
export interface SheetImage {
  image: HTMLImageElement;
  /** An object URL of the image's bytes (revoked by `release`), or the exported file's URL. */
  src: string;
  /** Where the bytes came from. */
  from: 'preview' | 'export';
  /** Gives the object URL back; call once, when the image is no longer drawn. */
  release(): void;
}

/** What the loader needs of the browser, so a test can give its own. */
export interface SheetImageDeps {
  fetch(url: string, init: { signal?: AbortSignal }): Promise<{ status: number; blob(): Promise<Blob>; text(): Promise<string> }>;
  /** Resolves with the job once it has finished (the app's job tracker). */
  wait(job: Job): Promise<Job>;
  /** Loads an image from a URL; rejects when it cannot be decoded. */
  decode(src: string): Promise<HTMLImageElement>;
  createObjectUrl(blob: Blob): string;
  revokeObjectUrl(url: string): void;
}

const browser: SheetImageDeps = {
  fetch: (url, init) => fetch(url, init),
  wait: (job) => jobs.wait(job),
  decode: (src) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(src));
      image.src = src;
    }),
  createObjectUrl: (blob) => URL.createObjectURL(blob),
  revokeObjectUrl: (url) => URL.revokeObjectURL(url),
};

/** A promise that rejects when the signal aborts. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new Error('aborted'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** How long an image nobody draws any more is kept, so a remount (a hover, a route change) does not fetch it again. */
export const KEEP_MS = 2000;

export interface SheetImages {
  /**
   * Loads one sheet page's image. The caller calls `release` on what it gets. While the cache has no current image (a 202) the
   * answer waits for the export job; `onInterim` is called at once with the exported file, which is what the viewer showed before
   * the render cache, so a tile is not blank while it waits.
   */
  load(asset: AssetFileMeta, page?: number, signal?: AbortSignal, onInterim?: (image: SheetImage) => void): Promise<SheetImage>;
  /**
   * The same image for everyone who asks while someone holds it: one fetch, released when the last holder lets go. `subscribe`
   * hears the image the holders should draw now (at once if there is one, then the preview when it replaces the exported file).
   */
  acquire(asset: AssetFileMeta, page?: number): { promise: Promise<SheetImage>; subscribe(listener: (image: SheetImage) => void): void; release(): void };
  /** The image of a page when someone has already loaded it (still held, or kept for a moment), so a remount draws at once. */
  peek(asset: AssetFileMeta, page?: number): SheetImage | null;
}

export function createSheetImages(deps: SheetImageDeps, keepMs = KEEP_MS): SheetImages {
  const fromExport = async (asset: AssetFileMeta): Promise<SheetImage> => {
    const src = exportUrl(asset);
    return { image: await deps.decode(src), src, from: 'export', release: () => {} };
  };

  const fromBlob = async (blob: Blob): Promise<SheetImage> => {
    const src = deps.createObjectUrl(blob);
    try {
      return { image: await deps.decode(src), src, from: 'preview', release: () => deps.revokeObjectUrl(src) };
    } catch (err) {
      deps.revokeObjectUrl(src);
      throw err;
    }
  };

  async function load(asset: AssetFileMeta, page = 0, signal?: AbortSignal, onInterim?: (image: SheetImage) => void): Promise<SheetImage> {
    if (!asset.sheet) return fromExport(asset);
    const url = sheetSource(asset, page);
    let res = await deps.fetch(url, { signal });
    if (res.status === 202) {
      // The cache had no current image: the server queued an export for this sheet. Show the exported file meanwhile, wait for
      // that job, then look once more.
      const queued = parseJson(await res.text(), previewQueuedSchema, 'the preview route');
      if (!queued.ok) return fromExport(asset);
      if (onInterim) fromExport(asset).then(onInterim, () => {});
      const finished = await abortable(deps.wait(queued.value.job as Job).catch(() => null), signal);
      if (finished?.state !== 'succeeded') return fromExport(asset);
      res = await deps.fetch(url, { signal });
    }
    if (res.status !== 200) return fromExport(asset);
    return fromBlob(await res.blob());
  }

  interface Held {
    promise: Promise<SheetImage>;
    holders: number;
    /** What holders draw now: the exported file while the export runs, then the final image. */
    value?: SheetImage;
    final: boolean;
    listeners: Set<(image: SheetImage) => void>;
    timer?: ReturnType<typeof setTimeout>;
  }
  const held = new Map<string, Held>();

  function acquire(asset: AssetFileMeta, page = 0) {
    const key = sheetSource(asset, page);
    let entry = held.get(key);
    if (!entry) {
      const made: Held = { promise: undefined as unknown as Promise<SheetImage>, holders: 0, final: false, listeners: new Set() };
      const show = (image: SheetImage) => {
        made.value = image;
        for (const listener of made.listeners) listener(image);
      };
      made.promise = load(asset, page, undefined, (interim) => made.final || show(interim));
      // A load that fails is not remembered: the next holder tries again.
      made.promise.then(
        (loaded) => {
          made.final = true;
          show(loaded);
        },
        () => held.delete(key),
      );
      entry = made;
      held.set(key, entry);
    }
    clearTimeout(entry.timer);
    entry.holders++;
    const mine = entry;
    let released = false;
    return {
      promise: mine.promise,
      subscribe(listener: (image: SheetImage) => void) {
        mine.listeners.add(listener);
        if (mine.value) listener(mine.value);
      },
      release() {
        if (released) return;
        released = true;
        if (--mine.holders > 0) return;
        mine.timer = setTimeout(() => {
          if (mine.holders > 0 || held.get(key) !== mine) return;
          held.delete(key);
          mine.promise.then((loaded) => loaded.release(), () => {});
        }, keepMs);
        (mine.timer as unknown as { unref?: () => void }).unref?.();
      },
    };
  }

  const peek = (asset: AssetFileMeta, page = 0) => held.get(sheetSource(asset, page))?.value ?? null;

  return { load, acquire, peek };
}

/** The viewer's loader: the browser's `fetch`, the app's job tracker, object URLs. */
export const sheetImages = createSheetImages(browser);
export const loadSheetImage = sheetImages.load;
export const acquireSheetImage = sheetImages.acquire;
export const peekSheetImage = sheetImages.peek;

/**
 * One sheet page's image and a URL for it: `image` is null while it loads, `failed` when it cannot be shown. While the render
 * cache has no current image it is the exported file, and the preview replaces it when the export job has finished.
 */
export function useSheetImage(asset: AssetFileMeta, page = 0) {
  const source = sheetSource(asset, page);
  const [loaded, setLoaded] = useState<{ source: string; image: HTMLImageElement; src: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    const held = acquireSheetImage(asset, page);
    held.subscribe((shown) => live && setLoaded({ source, image: shown.image, src: shown.src }));
    held.promise.catch(() => live && setFailed(true));
    return () => {
      live = false;
      held.release();
    };
    // The URL names everything the image depends on (project, sheet, page, modification times).
  }, [source]);
  // An image someone already holds is there on the first render: a thumbnail that plays through clips never blinks between them.
  const kept = peekSheetImage(asset, page);
  const current = loaded?.source === source ? loaded : kept;
  return { image: current?.image ?? null, src: current?.src ?? null, failed };
}
