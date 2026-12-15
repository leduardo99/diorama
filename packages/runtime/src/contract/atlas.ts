/**
 * The atlas JSON every Diorama sheet is exported with (`apps/cli/export.ts`): the cells of its picture (`frames`), its layout
 * (`meta`) and, in `meta.data`, what a player needs to know about it. docs/guides/rig/04-atlas-contract.md is the contract.
 */

import type { CharacterManifest } from './character.js';
import type { EffectMeta } from './effect.js';
import type { ItemMeta } from './item.js';
import type { PieceClipData, PieceClipSheet, PieceHeight, PieceNavData, PieceRow, PieceTile } from './scenery.js';
import type { Grid, SceneLayoutItem, SceneNavigation, SpaceData } from './scene.js';
import type { FontMeta, Insets, UiBox } from './ui.js';

/** A point: on the floor in world units, or on the screen in px, as each use says. */
export interface Vec2 {
  x: number;
  y: number;
}

/** A rectangle in px. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A named moment of a clip, on a frame (0-based): `hit`, `cast`, `release`, `cancel`, `land`, `step:<leg>`, `spawn:<socket>`. */
export interface AtlasEvent {
  frame: number;
  name: string;
}

/** Points on the body where effects appear. x, y are logical px from the cell's top-left; d > 0 is in front of the body. */
export interface AtlasSockets {
  names: string[];
  frames: Record<string, Array<[x: number, y: number, d: number]>>;
}

/** A cell of the sheet's picture, in exported px. A packed sheet (trimmed frames) adds where the cell was cut from. */
export interface AtlasFrame extends Rect {
  /** The same cell in logical px (exported px over `meta.scale`). */
  logical?: Rect;
  direction?: string;
  frame?: number;
  /** Packed sheets with more than one page: the index of the page (`meta.pages`) the frame is on. */
  page?: number;
  /** Packed sheets: the trimmed frame's offset inside its untrimmed cell, and the cell's size (exported px). */
  ox?: number;
  oy?: number;
  cellW?: number;
  cellH?: number;
}

/** What the export measured on a character clip (`@diorama/rig` `checkClip`), in world units. */
export interface ClipMotion {
  boneDrift: number;
  footSlide: number | null;
  lowestFoot: number;
  lowestJoint: number;
  loopGap: number;
  warnings: string[];
}

/** One grip check's worst value over a sheet's facings and frames (`@diorama/rig` `GripMeasure`). */
export interface GripMeasure {
  worst: number;
  /** The frame it is in, `<DIR>_<n>` as in `sockets`. */
  frame: string;
  hand: 'left' | 'right';
  /** Frames past the check's limit, of those measured. */
  failing: number;
  of: number;
}

/** What the export measured on how a character's hands hold what it holds (`@diorama/rig` `checkGrips`): ratios of the hand, the arm and a palm. */
export interface ClipGrips {
  gripGap: GripMeasure | null;
  openHandHolding: GripMeasure | null;
  wristLimit: GripMeasure | null;
  reachStretch: GripMeasure | null;
  gripDrift: GripMeasure | null;
  handleTooShort: GripMeasure | null;
  errors: string[];
  warnings: string[];
  notes: string[];
}

/** `meta.data`: what the engine says a sheet is. Each role fills its own fields. */
export interface AtlasData {
  /** Written by the engine for characters; assets exported before that are classified by fallback rules (contract §6). */
  role?: string;
  /** The contract version the sheet was written for (`CONTRACT`). */
  contract?: number;
  clipKind?: 'locomotion' | 'idle' | 'action';
  /** The clip's kind: idle, walk, run, attack, skill, hit, death... (docs/guides/rig/04-atlas-contract.md). */
  action?: string;
  key?: string;
  tags?: string[];
  hold?: boolean;
  /** Root motion: forward world units from the start at each frame, then at the end (frames + 1 values). */
  travel?: number[];
  /** What `travel` is in, in words. */
  travelUnits?: string;
  /** The export's own check of a character clip (bone drift, foot slide, loop gap, warnings): not needed to play it. */
  motion?: ClipMotion;
  /** The export's check of how a character's hands hold what it holds, for a character holding an item that says how it is held: not needed to play it. */
  grips?: ClipGrips;
  sockets?: AtlasSockets;
  /** The character's manifest on a character sheet; on a gear item only the id of the character it is worn by. */
  character?: CharacterManifest | string;
  /** A gear item (`role: 'gear'`): the catalog part it shows, its equipment slot (`equip`, when it has one), slot and side. */
  part?: string;
  equip?: string;
  /** What a gear item, a prop or a piece of scenery is called and the group it belongs to ('head', 'door', 'wall'...). */
  label?: string;
  group?: string;
  slot?: string;
  side?: number;
  skeleton?: string;
  /** A character clip's name; on a piece's clip sheet, the clip it plays (frames, fps, loop, from, to, events). */
  clip?: string | PieceClipSheet;
  loop?: boolean;
  seconds?: number;
  groundSpeed?: number;
  groundSpeedUnits?: string;
  events?: AtlasEvent[];
  /** Visual effects (`role: 'vfx'`), with the camera they were drawn for. */
  effect?: EffectMeta;
  camera?: { tilt: number; heightBoost?: number };
  /** Item icons (`role: 'icon'`). */
  item?: ItemMeta;
  /** Interface pieces (`role: 'ui'`): what it is for, and what a game needs to stretch or fill it. */
  kind?: string;
  nineSlice?: Insets;
  /** Interface pieces: one row per state (nine-slices, images). Scenery pieces: the states it rests in. */
  states?: string[];
  fillBox?: UiBox;
  grows?: 'right' | 'left' | 'up' | 'down';
  /** Bars: the layers, one frame each, in sheet order ('back', 'fill', 'frame', then the optional 'cap'). */
  layers?: string[];
  /** Bars: the cap, a frame drawn with the bright edge at the full end of `fillBox`, within `width` logical px of it. */
  cap?: { width: number };
  /** Slots: the margin round the well (logical px), so a slot for an icon is the icon plus these. */
  content?: Insets;
  measure?: string;
  font?: FontMeta;
  /** Portrait frames: the window (logical px) a portrait shows through. */
  window?: UiBox;
  /** Cursors: the point that clicks (logical px from the cell's top-left; `meta.pivot` marks it too). */
  hotspot?: Vec2;
  /** Scenery pieces: the piece, the sheet of each resting state and the clips between them (guide 05 of volume). */
  piece?: string;
  /** The state this sheet shows, one of `states`. */
  state?: string;
  stateSheets?: Record<string, string>;
  clips?: Record<string, PieceClipData>;
  nav?: PieceNavData;
  footprint?: [number, number];
  /** 0 on the ground (floors, decals), 1 standing. */
  layer?: number;
  /** One per frame: the neighbour mask and the variant it is drawn for. */
  tiles?: PieceTile[];
  /** How many looks it comes in, and their names. */
  variants?: number;
  variantLabels?: string[];
  /** Its nominal height, world units and screen px; a wall or fence in several heights has one row per height. */
  height?: { world: number; screen: number };
  heights?: PieceHeight[];
  connect?: string;
  maskBits?: Record<string, number>;
  joins?: string[];
  priority?: number;
  /** The space profile the scenery, scene or effect was drawn in (`@diorama/volume` `spaceData`). */
  space?: SpaceData;
  /** Scenes (`role: 'scene'`): the grid, where cell (0, 0)'s centre is in the picture (logical px), the layout and the navigation. */
  cols?: number;
  /** A scene's rows; on a piece's sheet, what its rows are ('heights', or the facing and variant of each row of a clip sheet). */
  rows?: number | 'heights' | PieceRow[];
  grid?: Grid;
  origin?: Vec2;
  walls?: string;
  layout?: SceneLayoutItem[];
  navigation?: SceneNavigation;
  /** Role → material name overrides the scene was drawn with, when it had any. */
  materials?: Record<string, string>;
}

/** The layout of a sheet: its mode, frames, facings (rows) and their yaws, pivot, fps and export scale, and `data`. */
export interface AtlasMeta {
  project?: string;
  mode?: string;
  frameCount?: number;
  directions?: string[];
  directionFacings?: number[];
  directionOrder?: string;
  pivot?: { x: number; y: number; logical?: { x: number; y: number } };
  data?: AtlasData;
  frameWidth?: number;
  frameHeight?: number;
  fps?: number;
  width?: number;
  height?: number;
  scale?: number;
  format?: string;
  image?: string;
  animations?: Record<string, number[]>;
  /** Packed sheets (`--trim`): the frames are cut to their drawn pixels and packed in pages; `pages` names the image files when there is more than one. */
  trimmed?: boolean;
  pages?: string[];
  /** Grid and compact sheets of a folder (`mode: 'grid' | 'compact'`): how many sheets it holds, the gap between them and its columns and rows. */
  itemCount?: number;
  gap?: number;
  cols?: number;
  rows?: number;
  /** Contract 2: the hash of the style-lock reads the sheet was drawn from; it changes only when what the sheet read changes. Absent for a project with no lock. */
  lockHash?: string;
  /** Contract 2: how to sample the image when it is drawn scaled. Absent means `linear`; `nearest` is for pixel art. */
  filter?: 'nearest' | 'linear';
  /** Contract 2: the whole-number scale the sheet is meant to be shown at. A suggestion: scale by whole numbers only. */
  displayScale?: number;
  /** Contract 2: transparent pixels around each cell. */
  padding?: number;
  /** Contract 3: the normal and emissive maps of a sheet that opted in. Absent on every sheet without maps, which also says no `contract` in its `data`. */
  maps?: MapsInfo;
}

/** Contract 3: which way a normal map's Y runs. `y-up` is OpenGL's (green high where the surface faces the top of the screen), `y-down` is DirectX's. */
export type NormalConvention = 'y-up' | 'y-down';

/**
 * Contract 3, `meta.maps`: the maps a sheet carries besides its color, each an image with the color sheet's size, cells, padding, trim rectangles and pivot. Each `image` is a file in
 * the atlas's own folder, named like `meta.image`; a sheet packed in pages (`--trim`) has the maps' pages named like the color's (`<name>.normal.png`, `<name>.normal.1.png`).
 */
export interface MapsInfo {
  /** A unit normal per pixel, `(n * 0.5 + 0.5) * 255` in red, green and blue, in camera space. Outside the picture's mask it is the neutral normal (128, 128, 255). */
  normal?: { image: string; convention: NormalConvention; encoding: 'rgb8' };
  /** The sheet's glowing pixels in their own color, with the color sheet's alpha; transparent everywhere else. A player draws it unlit, over the color, additively. */
  emissive?: { image: string };
}

/** An exported atlas JSON. */
export interface Atlas {
  meta: AtlasMeta;
  frames: Record<string, AtlasFrame>;
}
