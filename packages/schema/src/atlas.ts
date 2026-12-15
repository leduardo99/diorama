/**
 * The atlas JSON the exporter writes beside every sheet, as strict schemas: the layout of the picture (`meta`), its cells
 * (`frames`) and, in `meta.data`, what a player needs to know about it, by role. `tests/runtime/contract.test.ts` checks
 * the types these infer against the runtime's contract types (`packages/runtime/src/contract/`), so a field added on one
 * side and not the other fails the type check.
 *
 * The engine's own roles (character, gear, icon, the scenery pieces, scene, ui, vfx) are strict: an unknown key or a wrong
 * type is an error. `defineAsset({ data })` is also the channel for a game's own extra data, so a sheet whose `data` has no
 * role of the engine's keeps it open (`customAtlasSchema`); `validateAtlas` picks the right one.
 */

import { z } from 'zod';
import { formatIssues, parseJson, validate, type ParsedJson, type SchemaIssue, type SchemaResult } from './issues.js';

const num = z.number();
const str = z.string();
const vec2 = z.strictObject({ x: num, y: num });
const rect = z.strictObject({ x: num, y: num, width: num, height: num });
const insets = z.strictObject({ left: num, top: num, right: num, bottom: num });
const box = z.strictObject({ x: num, y: num, w: num, h: num });
const event = z.strictObject({ frame: num, name: str });
const camera = z.strictObject({ tilt: num, heightBoost: num.optional() });

// --- characters -------------------------------------------------------------------------------------------------------

const sockets = z.strictObject({ names: z.array(str), frames: z.record(str, z.array(z.tuple([num, num, num]))) });

const clipMotion = z.strictObject({ boneDrift: num, footSlide: num.nullable(), lowestFoot: num, lowestJoint: num, loopGap: num, warnings: z.array(str) });

const gripMeasure = z.strictObject({ worst: num, frame: str, hand: z.enum(['left', 'right']), failing: num, of: num });
const clipGrips = z.strictObject({
  gripGap: gripMeasure.nullable(),
  openHandHolding: gripMeasure.nullable(),
  wristLimit: gripMeasure.nullable(),
  reachStretch: gripMeasure.nullable(),
  gripDrift: gripMeasure.nullable(),
  handleTooShort: gripMeasure.nullable(),
  errors: z.array(str),
  warnings: z.array(str),
  notes: z.array(str),
});

const manifestClip = z.strictObject({
  key: str,
  name: str.optional(),
  kind: str,
  category: str,
  tags: z.array(str),
  loop: z.boolean(),
  hold: z.boolean(),
  seconds: num,
  frames: num,
  fps: num,
  groundSpeed: num,
  events: z.array(event),
  travel: z.array(num).optional(),
  wields: z.strictObject({ main: z.array(str).optional(), off: z.array(str).optional() }).optional(),
  usable: z.boolean().optional(),
});
const effectCue = z.strictObject({ on: str, effect: str, at: str.optional(), motion: z.enum(['fly', 'follow', 'stay']).optional() });
const wieldHand = z.strictObject({ part: str, class: str, hands: z.union([z.literal(1), z.literal(2)]) });
const characterManifest = z.strictObject({
  name: str,
  label: str.optional(),
  skeleton: str.optional(),
  cell: z.strictObject({ width: num, height: num }).optional(),
  pivot: vec2.optional(),
  scale: num,
  directions: z.array(str),
  camera: camera.optional(),
  sockets: z.array(str),
  clips: z.array(manifestClip),
  controls: z.strictObject({ idle: str.optional(), move: z.array(str), actions: z.record(str, z.array(str)) }),
  effects: z.record(str, z.array(effectCue)).optional(),
  wield: z.strictObject({ main: wieldHand.optional(), off: wieldHand.optional() }).optional(),
  warnings: z.array(str).optional(),
});

// --- effects and items -------------------------------------------------------------------------------------------------

const effectMeta = z.strictObject({
  id: str,
  label: str.optional(),
  kind: str,
  frames: num,
  fps: num,
  loop: z.boolean(),
  layer: z.enum(['ground', 'air']),
  height: num,
  size: num,
  directions: num,
  events: z.array(event).optional(),
  travel: z.strictObject({ speed: num, range: num.optional() }).optional(),
  follows: str.optional(),
  followsSheet: str.optional(),
});

const itemMeta = z.strictObject({
  id: str,
  label: str,
  kind: str,
  rarity: str,
  rarityLabel: str.optional(),
  rarityColor: str.optional(),
  stack: num.optional(),
  description: str.optional(),
  gear: str.optional(),
  equip: str.optional(),
});

// --- space, scenes and scenery -----------------------------------------------------------------------------------------

const spaceData = z.strictObject({
  projection: str,
  preset: str.optional(),
  walls: str.optional(),
  scale: z.strictObject({ character: num, cell: num, wall: num, door: num, fence: num }),
  screen: z.strictObject({ cell: z.strictObject({ w: num, h: num }), character: num, wall: num, door: num, fence: num }),
});
const grid = z.strictObject({ screen: z.strictObject({ w: num, h: num }), cell: z.strictObject({ x: num, y: num }) });
const navCell = z.strictObject({ col: num, row: num });
const edge = z.enum(['N', 'W']);

const sceneNavigation = z.strictObject({
  cols: num,
  rows: num,
  cost: z.array(z.array(num)),
  walls: z.array(z.array(num)),
  doors: z.array(z.strictObject({ index: num, piece: str, col: num, row: num, edge, state: str.optional(), open: z.boolean() })),
  interactables: z.array(z.strictObject({ index: num, piece: str, kind: str, col: num, row: num, state: str.optional(), cells: z.array(navCell) })),
  posts: z.array(z.array(z.boolean())),
});

const sceneLayoutItem = z.strictObject({
  piece: str,
  frame: num,
  row: num,
  dir: num,
  mask: num,
  variant: num,
  pass: str,
  x: num,
  y: num,
  state: str.optional(),
  edge: edge.optional(),
  options: z.record(str, z.unknown()).optional(),
});

const pieceClipData = z.strictObject({ frames: num, fps: num.optional(), loop: z.boolean().optional(), from: str.optional(), to: str.optional(), events: z.array(event).optional(), sheet: str.optional() });
const pieceNavData = z.strictObject({ blocks: z.boolean().optional(), cost: num.optional(), passableIn: z.array(str).optional(), interact: str.optional(), interactIn: z.array(str).optional() });
const pieceClipSheet = z.strictObject({ name: str, frames: num, fps: num, loop: z.boolean(), from: str.optional(), to: str.optional(), events: z.array(event) });
const pieceTile = z.strictObject({ frame: num, mask: num, variant: num });
const pieceHeight = z.strictObject({ row: num, name: z.union([str, num]).optional(), world: num, screen: num });
const pieceRow = z.strictObject({ row: num, dir: num, variant: num });

// --- interface pieces --------------------------------------------------------------------------------------------------

const fontMeta = z.strictObject({ chars: str, cell: z.strictObject({ w: num, h: num }), baseline: num, lineHeight: num, spacing: num, advances: z.record(str, num) });

// --- meta.data, by role -----------------------------------------------------------------------------------------------

/** Every field of `meta.data` and its type; each role picks the ones it writes. */
const FIELDS = {
  contract: num,
  clipKind: z.enum(['locomotion', 'idle', 'action']),
  action: str,
  key: str,
  tags: z.array(str),
  hold: z.boolean(),
  travel: z.array(num),
  travelUnits: str,
  motion: clipMotion,
  grips: clipGrips,
  sockets,
  characterManifest,
  characterId: str,
  part: str,
  equip: str,
  label: str,
  group: str,
  slot: str,
  side: num,
  skeleton: str,
  clipName: str,
  clipSheet: pieceClipSheet,
  loop: z.boolean(),
  seconds: num,
  groundSpeed: num,
  groundSpeedUnits: str,
  events: z.array(event),
  effect: effectMeta,
  camera,
  item: itemMeta,
  kind: str,
  nineSlice: insets,
  states: z.array(str),
  fillBox: box,
  grows: z.enum(['right', 'left', 'up', 'down']),
  layers: z.array(str),
  cap: z.strictObject({ width: num }),
  content: insets,
  measure: str,
  font: fontMeta,
  window: box,
  hotspot: vec2,
  piece: str,
  state: str,
  stateSheets: z.record(str, str),
  clips: z.record(str, pieceClipData),
  nav: pieceNavData,
  footprint: z.tuple([num, num]),
  layer: num,
  tiles: z.array(pieceTile),
  variants: num,
  variantLabels: z.array(str),
  height: z.strictObject({ world: num, screen: num }),
  heights: z.array(pieceHeight),
  connect: str,
  maskBits: z.record(str, num),
  joins: z.array(str),
  priority: num,
  space: spaceData,
  cols: num,
  rowsCount: num,
  rowsPieces: z.array(pieceRow),
  rowsHeights: z.literal('heights'),
  grid,
  origin: vec2,
  walls: str,
  layout: z.array(sceneLayoutItem),
  navigation: sceneNavigation,
  materials: z.record(str, str),
} as const;

const F = FIELDS;
const optional = <T extends z.ZodType>(schema: T) => schema.optional();

/** The character sheets (`role: 'character'`): one clip of a character. */
const characterData = z.strictObject({
  role: z.literal('character'),
  contract: optional(F.contract),
  clipKind: optional(F.clipKind),
  action: optional(F.action),
  key: optional(F.key),
  tags: optional(F.tags),
  hold: optional(F.hold),
  travel: optional(F.travel),
  travelUnits: optional(F.travelUnits),
  motion: optional(F.motion),
  grips: optional(F.grips),
  sockets: optional(F.sockets),
  character: optional(F.characterManifest),
  skeleton: optional(F.skeleton),
  clip: optional(F.clipName),
  loop: optional(F.loop),
  seconds: optional(F.seconds),
  groundSpeed: optional(F.groundSpeed),
  groundSpeedUnits: optional(F.groundSpeedUnits),
  events: optional(F.events),
});

/** A gear part worn by a character (`role: 'gear'`). */
const gearData = z.strictObject({
  role: z.literal('gear'),
  contract: optional(F.contract),
  part: optional(F.part),
  equip: optional(F.equip),
  label: optional(F.label),
  group: optional(F.group),
  slot: optional(F.slot),
  side: optional(F.side),
  kind: optional(F.kind),
  character: optional(F.characterId),
});

/** An item icon (`role: 'icon'`). */
const iconData = z.strictObject({ role: z.literal('icon'), contract: optional(F.contract), item: optional(F.item) });

/** A visual effect (`role: 'vfx'`). */
const effectData = z.strictObject({ role: z.literal('vfx'), contract: optional(F.contract), effect: optional(F.effect), camera: optional(F.camera), space: optional(F.space) });

/** The fields of a scenery piece's sheet, whichever of its roles: one shape for the six roles. */
const pieceShape = {
  contract: optional(F.contract),
  label: optional(F.label),
  group: optional(F.group),
  piece: optional(F.piece),
  state: optional(F.state),
  states: optional(F.states),
  stateSheets: optional(F.stateSheets),
  clips: optional(F.clips),
  clip: optional(F.clipSheet),
  nav: optional(F.nav),
  footprint: optional(F.footprint),
  layer: optional(F.layer),
  tiles: optional(F.tiles),
  variants: optional(F.variants),
  variantLabels: optional(F.variantLabels),
  height: optional(F.height),
  heights: optional(F.heights),
  connect: optional(F.connect),
  maskBits: optional(F.maskBits),
  joins: optional(F.joins),
  priority: optional(F.priority),
  space: optional(F.space),
  grid: optional(F.grid),
  rows: optional(z.union([F.rowsCount, F.rowsHeights, F.rowsPieces])),
};
// 'floor' is the role of a floor piece's state and clip sheets (its tile sheet says 'tile'): the engine writes both.
const SCENERY_ROLES = ['prop', 'door', 'wall', 'tile', 'floor', 'fence', 'decal'] as const;
const pieceVariant = <R extends (typeof SCENERY_ROLES)[number]>(role: R) => z.strictObject({ role: z.literal(role), ...pieceShape });
const pieceData = [pieceVariant('prop'), pieceVariant('door'), pieceVariant('wall'), pieceVariant('tile'), pieceVariant('floor'), pieceVariant('fence'), pieceVariant('decal')] as const;

/** A scene's picture (`role: 'scene'`). */
const sceneData = z.strictObject({
  role: z.literal('scene'),
  contract: optional(F.contract),
  cols: optional(F.cols),
  rows: optional(F.rowsCount),
  grid: optional(F.grid),
  origin: optional(F.origin),
  walls: optional(F.walls),
  layout: optional(F.layout),
  navigation: optional(F.navigation),
  space: optional(F.space),
  materials: optional(F.materials),
});

/** An interface piece (`role: 'ui'`). */
const uiData = z.strictObject({
  role: z.literal('ui'),
  contract: optional(F.contract),
  kind: optional(F.kind),
  nineSlice: optional(F.nineSlice),
  states: optional(F.states),
  fillBox: optional(F.fillBox),
  grows: optional(F.grows),
  layers: optional(F.layers),
  cap: optional(F.cap),
  content: optional(F.content),
  measure: optional(F.measure),
  font: optional(F.font),
  window: optional(F.window),
  hotspot: optional(F.hotspot),
});

/** `meta.data` of the engine's roles, told apart by `role`. */
export const atlasDataSchema = z.discriminatedUnion('role', [characterData, gearData, iconData, effectData, ...pieceData, sceneData, uiData]);

/** The roles the engine writes (the ones `atlasDataSchema` knows). */
export const ENGINE_ROLES = ['character', 'gear', 'icon', 'vfx', ...SCENERY_ROLES, 'scene', 'ui'] as const;

// --- the atlas ----------------------------------------------------------------------------------------------------------

const frame = z.strictObject({
  x: num,
  y: num,
  width: num,
  height: num,
  logical: rect.optional(),
  direction: str.optional(),
  frame: num.optional(),
  /** Packed sheets (`--trim`): the page the cell is on, where the cell was cut from, and the untrimmed cell's size. */
  page: num.optional(),
  ox: num.optional(),
  oy: num.optional(),
  cellW: num.optional(),
  cellH: num.optional(),
});

/**
 * A map's file name, as the atlas names it (contract 3, T-03-34): a path from the atlas's own folder, never one that leaves it. No scheme, no drive, no backslash, no
 * absolute path, no `..` segment and no empty one, so a game that joins it to the folder of the atlas can only reach what is under that folder.
 */
const mapImage = str.min(1).refine(
  (path) => !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path) && !path.startsWith('/') && !path.includes('\\') && !path.includes('\0') && path.split('/').every((name) => name !== '' && name !== '.' && name !== '..'),
  { message: 'a map is a file in the atlas\'s own folder: a relative path with no "..", no drive or scheme and no backslash' },
);

/**
 * Contract 3: the maps a volume sheet carries besides its color, present only when the sheet opted in. Each has the color sheet's size, cells, padding, trim rectangles and
 * pivot. `normal` is a unit normal per pixel (`(n * 0.5 + 0.5) * 255` in rgb, camera space), its `convention` says which way Y runs and `encoding` how it is stored;
 * `emissive` is the sheet's glowing pixels in their color, transparent elsewhere. A sheet packed in pages (`--trim`) has the maps' pages named like the color's.
 */
const mapsMeta = z.strictObject({
  normal: z.strictObject({ image: mapImage, convention: z.enum(['y-up', 'y-down']), encoding: z.literal('rgb8') }).optional(),
  emissive: z.strictObject({ image: mapImage }).optional(),
});

/** The layout of a sheet; `data` is whatever `dataSchema` says. */
const metaOf = <D extends z.ZodType>(dataSchema: D) =>
  z.strictObject({
    project: str.optional(),
    mode: z.enum(['strip', 'directions', 'grid', 'compact']),
    frameCount: num.optional(),
    directions: z.array(str).optional(),
    directionFacings: z.array(num).optional(),
    directionOrder: str.optional(),
    pivot: z.strictObject({ x: num, y: num, logical: vec2.optional() }).optional(),
    data: dataSchema.optional(),
    frameWidth: num.optional(),
    frameHeight: num.optional(),
    fps: num.optional(),
    width: num,
    height: num,
    scale: num,
    format: z.enum(['png', 'jpeg']),
    image: str,
    animations: z.record(str, z.array(num)).optional(),
    /** `--trim`: the frames are cut and packed in pages; `pages` names the files when there is more than one. */
    trimmed: z.boolean().optional(),
    pages: z.array(str).optional(),
    /** A grid or compact sheet of a folder: how many sheets it holds, the gap between them and its columns and rows. */
    itemCount: num.optional(),
    gap: num.optional(),
    cols: num.optional(),
    rows: num.optional(),
    /** Contract 2: the hash of the style-lock reads this sheet was drawn from (`sha256` of `{ version, reads }`); it changes only when what the sheet read changes. Absent for a project with no lock. */
    lockHash: str.optional(),
    /** Contract 2: how a player samples the image when it draws it scaled. Absent means `linear`; `nearest` keeps hard edges. No exporter writes it today. */
    filter: z.enum(['nearest', 'linear']).optional(),
    /** Contract 2: the whole-number scale the sheet is meant to be shown at. A suggestion: a player scales by whole numbers only. */
    displayScale: z.number().int().min(1).optional(),
    /** Contract 2: transparent pixels around each cell, so a scaled cell does not bleed into its neighbour. */
    padding: z.number().int().min(0).optional(),
    /** Contract 3: the normal and emissive maps of a sheet that opted in. Written with `data.contract: 3`; a sheet with no maps has neither. */
    maps: mapsMeta.optional(),
  });

/** An atlas of the engine's roles: strict at every level, `meta.data` told apart by `role`. */
export const atlasSchema = z.strictObject({ meta: metaOf(atlasDataSchema), frames: z.record(str, frame) });

/** An atlas whose `meta.data` is the game's own (no role of the engine's): strict everywhere but in `data`. */
export const customAtlasSchema = z.strictObject({ meta: metaOf(z.record(str, z.unknown())), frames: z.record(str, frame) });

export type AtlasDocument = z.infer<typeof atlasSchema>;

const isEngineRole = (role: unknown): boolean => (ENGINE_ROLES as readonly unknown[]).includes(role);

/**
 * Checks an atlas the way the exporter writes it: against `atlasSchema` when `meta.data` has a role of the engine's, else
 * against `customAtlasSchema`, whose `data` is the game's own. The value is returned as given.
 */
export function validateAtlas(value: unknown): SchemaResult<AtlasDocument> {
  const data = (value as { meta?: { data?: { role?: unknown } } } | null)?.meta?.data;
  const custom = data !== undefined && data !== null && typeof data === 'object' && !Array.isArray(data) && !isEngineRole(data.role);
  return (custom ? validate(value, customAtlasSchema) : validate(value, atlasSchema)) as SchemaResult<AtlasDocument>;
}

/**
 * Checks the `meta.data` an asset declares, before anything is drawn from it (the same strictness as `validateAtlas`: the
 * engine's roles are strict, a game's own data is open). Paths are those of the atlas it will be written in (`meta.data.…`).
 */
export function validateAtlasData(data: unknown): SchemaResult<unknown> {
  const custom = data !== null && typeof data === 'object' && !Array.isArray(data) && !isEngineRole((data as { role?: unknown }).role);
  const result = custom ? validate(data, z.record(str, z.unknown())) : validate(data, atlasDataSchema);
  return result.ok ? result : { ok: false, issues: result.issues.map((issue): SchemaIssue => ({ ...issue, path: ['meta', 'data', ...issue.path] })) };
}

/**
 * Reads only an atlas's `meta.mode`, whatever else it holds. Loose on purpose: a check of a project's layout must tell a
 * group sheet from a sheet of its own in the atlases of older exports too, which the strict schema may no longer accept.
 */
export const atlasModeSchema = z.looseObject({ meta: z.looseObject({ mode: str.optional() }).optional() });

/** Reads an atlas from its JSON text: like `parseJson`, with the schema `validateAtlas` picks. Never throws; the value is the document as it was read. */
export function parseAtlas(text: string, source: string): ParsedJson<AtlasDocument> {
  const read = parseJson(text, z.unknown(), source);
  if (!read.ok) return read;
  const result = validateAtlas(read.value);
  return result.ok ? result : { ok: false, issues: result.issues, lines: formatIssues(source, result.issues) };
}
