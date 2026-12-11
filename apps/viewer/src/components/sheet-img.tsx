import { useSheetImage } from '@/lib/sheet-source';
import type { AssetFileMeta } from '@/lib/types';

/** A sheet's whole image, from the render cache like every sheet image (lib/sheet-source.ts); nothing while it loads or when it cannot be shown. */
export function SheetImg({ asset, className }: { asset: AssetFileMeta; className?: string }) {
  const { src } = useSheetImage(asset);
  return src ? <img src={src} alt="" draggable={false} className={className} /> : null;
}
