/**
 * Reading exported sheets: what each one is (by `meta.data.role`, with the fallbacks of contract §6 for older atlases) and
 * which other sheets it needs. A host fetches the JSON, calls `readSheet`, and fetches `dependenciesOf` next.
 */

import type { Atlas, AtlasData, MapsInfo } from './contract/atlas.js';
import type { CharacterManifest } from './contract/character.js';
import { CONTRACT } from './contract/version.js';

/** A sheet's place in the assets, from the assets root and without extension: 'characters/guard/idle'. */
export type SheetPath = string;

/** What the host knows a sheet by: its path, and where its image is when it loads it from a url. Hosts may add their own fields. */
export interface SheetRef {
  path: SheetPath;
  url?: string;
}

/**
 * What a sheet is to a player:
 * - `character`: a clip of a character (a manifest, a skeleton or `role: 'character'`);
 * - `effect`: a visual effect (`role: 'vfx'`), played on cues;
 * - `ui` and `icon`: interface pieces and item icons, which are not placed on a scene;
 * - `sprite`: anything else that plays as it is (a prop, a piece of scenery, a scene's picture, an image without an atlas);
 * - `grid`: a grid or compact sheet, which has no playback order.
 */
export type SheetKind = 'character' | 'effect' | 'ui' | 'icon' | 'sprite' | 'grid';

/** A sheet as read: the host's handle on it, its atlas and what it is. */
export interface Sheet<A extends SheetRef = SheetRef> {
  asset: A;
  /** Null for an image exported without an atlas. */
  atlas: Atlas | null;
  kind: SheetKind;
  /** The picture's size in exported px. */
  size: { width: number; height: number };
  /** What could be read only in part (a newer contract than this runtime's). */
  warnings: string[];
}

/**
 * What was wrong with a file the runtime cannot read, in the codes `@diorama/schema` reports (declared here, the runtime
 * imports nothing): an unknown key, a value of another type, a required key left out, text that is not JSON.
 */
export type ContractCode = 'schema.unknown-key' | 'schema.wrong-type' | 'schema.missing' | 'schema.invalid-value' | 'schema.not-json' | 'schema.empty';

/** A file that is not an atlas the runtime can read: the message names its path, `code` says what is wrong and `hint` how to fix it. */
export class ContractError extends Error {
  constructor(
    readonly path: SheetPath,
    message: string,
    readonly code: ContractCode = 'schema.wrong-type',
    readonly hint: string = message,
  ) {
    super(`${path}: ${message}`);
    this.name = 'ContractError';
  }
}

/** The folder of a sheet path ('characters/guard'), '' at the root. */
export const dirnameOf = (path: SheetPath) => {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
};

/** The file name of a sheet path, without its folder: 'idle'. */
export const basenameOf = (path: SheetPath) => path.slice(path.lastIndexOf('/') + 1);

/** A sheet named by another: a path from the assets root when it has a `/`, else a sibling of the sheet that names it (as scenery pieces name their state and clip sheets). */
export const sheetNamed = (from: SheetPath, name: string): SheetPath => (name.includes('/') ? name : [dirnameOf(from), name].filter(Boolean).join('/'));

const refOf = <A extends SheetRef>(ref: A | SheetPath): A => (typeof ref === 'string' ? ({ path: ref } as A) : ref);

/** The manifest of a character sheet. A gear item names its wearer as plain text: that is not a manifest. */
export const manifestOf = (atlas: Atlas): CharacterManifest | undefined => {
  const character = atlas.meta.data?.character;
  return typeof character === 'object' ? character : undefined;
};

/** Whether a sheet plays (`strip` or `directions`): grid and compact sheets have no playback order. */
export const isAnimated = (atlas: Atlas) => atlas.meta.mode === 'strip' || atlas.meta.mode === 'directions';

/** A gear item (a helm, a shield) is something to place on the scene, never a character, whoever wears it in its sheet. */
export const isCharacter = (atlas: Atlas) =>
  atlas.meta.data?.role !== 'gear' && (atlas.meta.data?.role === 'character' || atlas.meta.data?.skeleton !== undefined || manifestOf(atlas) !== undefined);

function kindOf(atlas: Atlas): SheetKind {
  const role = atlas.meta.data?.role;
  if (role === 'vfx') return 'effect';
  if (role === 'icon') return 'icon';
  if (role === 'ui') return 'ui';
  if (!isAnimated(atlas)) return 'grid';
  return isCharacter(atlas) ? 'character' : 'sprite';
}

/** The keys of an atlas and of its `meta`, with the kind of value each holds (the fields of the contract's `Atlas` and `AtlasMeta`). */
const TOP_KEYS = ['meta', 'frames'] as const;
type Kind = 'string' | 'number' | 'boolean' | 'object' | 'array';
const META_KINDS: Record<string, Kind> = {
  project: 'string', mode: 'string', frameCount: 'number', directions: 'array', directionFacings: 'array', directionOrder: 'string', pivot: 'object', data: 'object',
  frameWidth: 'number', frameHeight: 'number', fps: 'number', width: 'number', height: 'number', scale: 'number', format: 'string', image: 'string', animations: 'object',
  trimmed: 'boolean', pages: 'array', itemCount: 'number', gap: 'number', cols: 'number', rows: 'number',
  lockHash: 'string', filter: 'string', displayScale: 'number', padding: 'number', maps: 'object',
};

const kindOfValue = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);
const article = (kind: string) => (/^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`);

/**
 * The strictness of `@diorama/schema` that reaches games: an atlas of this runtime's contract has no key at its top level
 * or in `meta` that the contract does not name, and each `meta` field holds the kind of value the contract says. Deeper
 * checks are the exporter's, which refuses to write an atlas the strict schema rejects.
 */
function checkAtlas(path: SheetPath, json: object, meta: object): void {
  for (const key of Object.keys(json)) {
    if (!(TOP_KEYS as readonly string[]).includes(key)) throw new ContractError(path, `${key}: unknown key "${key}". Allowed keys: ${TOP_KEYS.join(', ')}`, 'schema.unknown-key', `unknown key "${key}". Allowed keys: ${TOP_KEYS.join(', ')}`);
  }
  for (const [key, value] of Object.entries(meta)) {
    const kind = META_KINDS[key];
    if (!kind) {
      const hint = `unknown key "${key}". Allowed keys: ${Object.keys(META_KINDS).join(', ')}`;
      throw new ContractError(path, `meta.${key}: ${hint}`, 'schema.unknown-key', hint);
    }
    if (value !== undefined && kindOfValue(value) !== kind) {
      const hint = `expected ${article(kind)}, got ${article(kindOfValue(value))}`;
      throw new ContractError(path, `meta.${key}: ${hint}`, 'schema.wrong-type', hint);
    }
  }
}

/**
 * Whether a map's `image` stays inside the atlas's own folder (T-03-34): a relative path of plain names, with no `..`, no empty name, no drive or scheme and no backslash.
 * A game joins it to the folder it fetched the atlas from, so this is what keeps an atlas from pointing it elsewhere.
 */
export const isMapPath = (image: unknown): image is string =>
  typeof image === 'string' && image !== '' && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(image) && !image.includes('\\') && !image.includes('\0') && image.split('/').every((name) => name !== '' && name !== '.' && name !== '..');

/** `meta.maps` read for what a player needs: each map's file and, for the normal map, the way its Y runs. A map with a path that leaves the atlas's folder is a `ContractError`. */
function checkMaps(path: SheetPath, meta: object): void {
  const maps = (meta as { maps?: unknown }).maps;
  if (maps === undefined) return;
  const bad = (hint: string, code: ContractCode = 'schema.invalid-value'): never => {
    throw new ContractError(path, `meta.maps: ${hint}`, code, hint);
  };
  if (maps === null || typeof maps !== 'object' || Array.isArray(maps)) return bad(`expected an object, got ${article(kindOfValue(maps))}`, 'schema.wrong-type');
  for (const [name, map] of Object.entries(maps)) {
    if (name !== 'normal' && name !== 'emissive') return bad(`unknown key "${name}". Allowed keys: normal, emissive`, 'schema.unknown-key');
    if (map === null || typeof map !== 'object' || Array.isArray(map)) return bad(`${name}: expected an object, got ${article(kindOfValue(map))}`, 'schema.wrong-type');
    const image = (map as { image?: unknown }).image;
    if (image === undefined) return bad(`${name}.image is missing`, 'schema.missing');
    if (!isMapPath(image)) return bad(`${name}.image "${String(image)}" is not a file in the atlas's own folder: a relative path with no "..", no drive or scheme and no backslash`);
    if (name === 'normal') {
      const convention = (map as { convention?: unknown }).convention;
      if (convention !== 'y-up' && convention !== 'y-down') return bad(`normal.convention is ${convention === undefined ? 'missing' : `"${String(convention)}"`}: a normal map says "y-up" or "y-down"`, convention === undefined ? 'schema.missing' : 'schema.invalid-value');
    }
  }
}

/** The maps a sheet carries (contract 3), or null for a sheet with none. The paths are as the atlas names them, relative to the atlas's folder (`mapPath` joins them). */
export const mapsOf = (atlas: Atlas): MapsInfo | null => atlas.meta.maps ?? null;

/** A map's path as a sheet path: the folder of the sheet it belongs to and the file name the atlas gives it (`props/sphere` and `sphere.normal.png` are `props/sphere.normal.png`). */
export const mapPath = (sheet: SheetPath, image: string): string => [dirnameOf(sheet), image].filter(Boolean).join('/');

/**
 * Reads an exported atlas JSON. Throws a `ContractError` naming the path when it is not an atlas (not an object, or no
 * `meta` object). Cells that are not listed by name (no `frames`, or `frames` in another shape, such as the array of
 * other packers) are taken from the grid of `frameWidth` × `frameHeight`, with a warning when `frames` was there.
 */
export function readSheet<A extends SheetRef = SheetRef>(ref: A | SheetPath, json: unknown): Sheet<A> {
  const asset = refOf(ref);
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ContractError(asset.path, 'an atlas is a JSON object with `meta` and `frames`', 'schema.wrong-type');
  const { meta, frames } = json as { meta?: unknown; frames?: unknown };
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new ContractError(asset.path, 'the atlas has no `meta` object', !meta ? 'schema.missing' : 'schema.wrong-type');
  const named = !!frames && typeof frames === 'object' && !Array.isArray(frames);
  const atlas = (named ? json : { ...json, frames: {} }) as Atlas;
  const warnings: string[] = [];
  if (frames !== undefined && !named) warnings.push(`${asset.path}: \`frames\` is not an object of cells by name: the cells are taken from the grid`);
  const data = (meta as { data?: unknown }).data;
  const contract = data !== null && typeof data === 'object' ? (data as { contract?: unknown }).contract : undefined;
  if (typeof contract === 'number' && contract > CONTRACT) warnings.push(`${asset.path}: written for contract ${contract}, read as contract ${CONTRACT}`);
  // An atlas written for a newer contract may carry keys this runtime does not know: it is read, with the warning above.
  else checkAtlas(asset.path, json, meta);
  checkMaps(asset.path, meta);
  return { asset, atlas, kind: kindOf(atlas), size: { width: atlas.meta.width ?? 0, height: atlas.meta.height ?? 0 }, warnings };
}

/** An image exported without an atlas: one frame, played as a sprite. */
export function imageSheet<A extends SheetRef = SheetRef>(ref: A | SheetPath, size: { width: number; height: number }): Sheet<A> {
  return { asset: refOf(ref), atlas: null, kind: 'sprite', size, warnings: [] };
}

/**
 * What to fetch next for a sheet to play:
 * - a character's other clips (the manifest's keys, siblings of the sheet) and the effects it cues (`vfx/<id>`);
 * - an effect's `follows` (`followsSheet`, or `vfx/<follows>`);
 * - a piece of scenery's state and clip sheets (siblings unless they name a path).
 * Paths are listed once, in that order, never the sheet itself. A scene names its pieces by id only; their sheets come with C2.
 */
export function dependenciesOf(sheet: Sheet): SheetPath[] {
  const out = new Set<SheetPath>();
  const atlas = sheet.atlas;
  const path = sheet.asset.path;
  if (!atlas) return [];
  const data: AtlasData = atlas.meta.data ?? {};
  const manifest = manifestOf(atlas);
  if (sheet.kind === 'character' && manifest) {
    for (const clip of manifest.clips) out.add(sheetNamed(path, clip.key));
    for (const cues of Object.values(manifest.effects ?? {})) for (const cue of cues) out.add(`vfx/${cue.effect}`);
  }
  if (sheet.kind === 'effect') {
    const effect = data.effect;
    if (effect?.followsSheet) out.add(effect.followsSheet);
    else if (effect?.follows) out.add(`vfx/${effect.follows}`);
  }
  for (const name of Object.values(data.stateSheets ?? {})) out.add(sheetNamed(path, name));
  for (const clip of Object.values(data.clips ?? {})) if (clip.sheet) out.add(sheetNamed(path, clip.sheet));
  out.delete(path);
  return [...out];
}
