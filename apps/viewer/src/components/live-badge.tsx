import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useT } from '@/i18n';
import { cn } from '@/lib/utils';

/**
 * On what the viewer draws live in the browser (the Playground, the Customize tab): it is there for quick edits, not the image the
 * exporter writes and the checks read, which is the cached render (lib/sheet-source.ts). The tooltip says so.
 */
export function LiveBadge({ className }: { className?: string }) {
  const { t } = useT();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" tabIndex={0} className={cn('bg-background/80', className)}>
          {t('live.nonCanonical')}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{t('live.nonCanonicalHint')}</TooltipContent>
    </Tooltip>
  );
}
