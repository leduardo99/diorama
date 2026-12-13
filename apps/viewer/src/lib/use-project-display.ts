import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { assetsQuery } from './queries';
import { projectDisplay, type FilterMeta } from './sheet-filter';

const SMOOTH: FilterMeta = { filter: null, displayScale: null };

/**
 * How the live renders of the open project are shown (`projectDisplay` in `lib/sheet-filter.ts`): they draw the engine in the browser
 * and have no sheet of their own, so they follow what the project's exports say. Smooth until the project has exported sheets.
 */
export function useProjectDisplay(): FilterMeta {
  const { project } = useParams({ strict: false });
  const { data } = useQuery({ ...assetsQuery, select: (assets) => projectDisplay(assets.filter((asset) => asset.project === project)) });
  return data ?? SMOOTH;
}
