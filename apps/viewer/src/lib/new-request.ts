/**
 * The job request the "New" dialog posts for its tab: the fields that tab's command reads and nothing else, since
 * `jobRequestSchema` (`@diorama/schema`) refuses a field its command does not read. The dialog has already turned its
 * "none" choices into empty strings.
 */
import type { NewTab } from './types';

export interface NewForm {
  name: string;
  style: boolean;
  genre: string;
  character: string;
  project: string;
  subpath: string;
  engine: 'volume' | 'rig';
  size: string;
  frames: string;
  fps: string;
  directions: string;
  skeleton: string;
  clip: string;
  sheet: string;
  gap: string;
  cols: string;
  both: boolean;
  mockup: boolean;
}

export function newRequest(tab: NewTab, v: NewForm): Record<string, unknown> {
  switch (tab) {
    case 'new-project':
      return { command: tab, name: v.name, style: v.style, genre: v.genre, character: v.character };
    case 'new-asset':
      return {
        command: tab, project: v.project, subpath: v.subpath, engine: v.engine, frames: v.frames, size: v.size, fps: v.fps,
        directions: v.directions, skeleton: v.skeleton, clip: v.clip,
      };
    case 'export':
      return { command: tab, project: v.project, subpath: v.subpath, sheet: v.sheet, gap: v.gap, cols: v.cols, both: v.both, mockup: v.mockup };
  }
}
