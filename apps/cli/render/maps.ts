/**
 * What the export knows about a sheet's maps (VOL-02, EXP-01, atlas contract 3, D-14): which maps the style lock asks for, the files they are written to, and the
 * stamp a sheet that carries them gets. The map PNGs are made in apps/cli/render/render-sheet.ts (the normal map is a second render of the sheet, the emissive map is
 * derived from the color picture by apps/cli/render/emissive.ts); this file only names things.
 *
 * Only a sheet that carries a map is stamped (`meta.data.contract: 3`, `meta.maps`): every atlas without maps stays byte for byte what it was (D-45).
 */

import { basename } from 'node:path';
import { pageFile } from '../trim.js';
import type { MapsWanted } from './backend.js';

/** The atlas contract a sheet with maps is written for. `tests/runtime/contract.test.ts` pins it to the runtime's `CONTRACT`. */
export const MAPS_CONTRACT = 3;

/** The way a normal map's Y runs: OpenGL's, up, which is what Phaser's lighting reads (the sphere test of tests/phaser/lit.test.ts proves it). */
export const NORMAL_CONVENTION = 'y-up';

/** The kinds of map a sheet can carry, and the infix of their files. */
export type MapKind = 'normal' | 'emissive';

/** What the style lock asks every sheet for, and the colors the emissive map is made of. */
export interface LockMaps extends MapsWanted {
  /** The `#rrggbb` colors of the tokens `palette.emissive` lists, in the lock's order. */
  emissiveHexes: string[];
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The maps the style lock asks for, read from the lock as it was parsed (the exporter does not validate the lock: `check` and `inspect` do). Only a literal `true` asks for a map;
 * a token of `palette.emissive` that is not a token or has no `#rrggbb` color is left out here, and `check` names it. No lock, or one without `maps`, asks for none.
 */
export function lockMapsOf(lock: unknown): LockMaps {
  const root = (typeof lock === 'object' && lock !== null ? lock : {}) as { maps?: { normal?: unknown; emissive?: unknown }; palette?: { tokens?: Record<string, unknown>; emissive?: unknown } };
  const names = Array.isArray(root.palette?.emissive) ? (root.palette!.emissive as unknown[]) : [];
  const tokens = root.palette?.tokens ?? {};
  const emissiveHexes = names.flatMap((name) => (typeof name === 'string' && typeof tokens[name] === 'string' && HEX.test(tokens[name] as string) ? [tokens[name] as string] : []));
  return { normal: root.maps?.normal === true, emissive: root.maps?.emissive === true, emissiveHexes };
}

/** The file name of a sheet's map page, next to its atlas: `props/sphere.ts` is `sphere.normal.png` for the first page and `sphere.normal.1.png` for the next. */
export const mapFile = (sheetBase: string, kind: MapKind, page: number): string => pageFile(`${basename(sheetBase)}.${kind}`, page, 'png');

/**
 * How many pixels the normal of a surface travels over the ink line and the edge pixels around it (`finishNormalMap`): the width of a project's contour, at the scale a sheet is
 * exported at. A contour is about 1.5 to 3 logical pixels wide (the camera's default is 1.7 times the widest line of a part), so 2.5 per logical pixel of scale, at least 2 and at most 8:
 * enough to cover the line, and no more than that, so a pixel the picture draws far from every surface stays neutral.
 */
export function normalSpreadReach(scale: number): number {
  return Math.min(8, Math.max(2, Math.ceil(2.5 * scale)));
}
