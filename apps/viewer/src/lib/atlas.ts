/**
 * Shapes written by apps/cli/export.ts and helpers to turn an atlas into playable frames. The contract's types and the frame
 * helpers live in `@diorama/runtime`, which games share; this module re-exports them for the viewer and adds what only the
 * viewer shows (the compass of the direction picker, how a sheet is played in the Details window).
 */

import { isAnimated, type Atlas } from '@diorama/runtime';

export type { Atlas, EffectMeta, Insets, Rect } from '@diorama/runtime';
export { clipFrames, clipNames, eventsByFrame, eventsOf } from '@diorama/runtime';

/** Compass layout for the direction picker: row 0 faces the camera (S), each next row turns clockwise. */
export const COMPASS: ReadonlyArray<ReadonlyArray<string | null>> = [
  ['NW', 'N', 'NE'],
  ['W', null, 'E'],
  ['SW', 'S', 'SE'],
];

export type PlaybackKind = 'animated' | 'sheet' | 'still';

export function playbackKind(atlas: Atlas | undefined): PlaybackKind {
  if (!atlas) return 'still';
  return isAnimated(atlas) ? 'animated' : 'sheet';
}

/**
 * The whole cell a frame's rectangle belongs to (exported px): a packed sheet cuts each frame's empty margins and keeps where
 * the rest lay in it (`ox`, `oy`) and its size; in any other sheet the rectangle is the cell. Pivots are measured in the cell.
 */
export function cellOf(rect: { width: number; height: number; ox?: number; oy?: number; cellW?: number; cellH?: number }) {
  return { ox: rect.ox ?? 0, oy: rect.oy ?? 0, cellW: rect.cellW ?? rect.width, cellH: rect.cellH ?? rect.height };
}
