import { useEffect, useState } from 'react';
import { acquireSheetImage } from '../sheet-source';
import type { AssetFileMeta } from '../types';

/** Loads the sheet image of every asset once, from the render cache like every sheet image, and hands them to the scene by url. */
export function useSheetImages(assets: AssetFileMeta[]) {
  const [images, setImages] = useState<Map<string, HTMLImageElement>>(new Map());
  useEffect(() => {
    let live = true;
    const held = assets.map((asset) => {
      const one = acquireSheetImage(asset);
      one.promise.then(
        (loaded) => live && setImages((prev) => new Map(prev).set(asset.url, loaded.image)),
        () => {},
      );
      return one;
    });
    return () => {
      live = false;
      for (const one of held) one.release();
    };
  }, [assets]);
  return images;
}
