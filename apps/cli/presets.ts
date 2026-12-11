/**
 * The size presets of a pixel project (D-04): `templates/presets/<id>.json`, each a complete style lock, named by measure only
 * (`pixel-16`, `pixel-32`, `pixel-48`: the height of a standing character in pixels). `new-project --direction pixel --preset
 * <id>` writes one as the project's `style.lock.json`; nothing here is a look of Diorama's own, the palettes are a starting
 * point to replace or to import over (apps/cli/palette-import.ts).
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStyleLock, type StyleLock } from '@diorama/schema';

/** The preset a pixel project starts from when it names none. */
export const DEFAULT_PRESET = 'pixel-32';

/** The ids of the presets in `templates/presets/` under `repo`, sorted. */
export function presetIds(repo: string): string[] {
  const dir = resolve(repo, 'templates', 'presets');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)).sort();
}

/** The preset `id` as a style lock. Throws an Error that says what is wrong: an unknown id lists the presets there are. */
export function readPreset(repo: string, id: string): StyleLock {
  const ids = presetIds(repo);
  if (!ids.includes(id)) throw new Error(`unknown preset "${id}". Presets: ${ids.join(', ')}.`);
  const file = resolve(repo, 'templates', 'presets', `${id}.json`);
  const parsed = parseStyleLock(readFileSync(file, 'utf8'), `templates/presets/${id}.json`);
  if (!parsed.ok) throw new Error(`the preset "${id}" is not a valid style lock:\n${parsed.lines.join('\n')}`);
  return parsed.value;
}

/** The ids of the public palettes stored under `templates/presets/palettes/`: only those whose author's own page grants a licence (D-35). */
export function paletteIds(repo: string): string[] {
  const dir = resolve(repo, 'templates', 'presets', 'palettes');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)).sort();
}

/** The palette of the stored public palette `id`, with its `source`. Throws an Error that lists the palettes there are for an unknown id. */
export function readStoredPalette(repo: string, id: string): StyleLock['palette'] {
  const ids = paletteIds(repo);
  if (!ids.includes(id)) throw new Error(`no stored palette "${id}"${ids.length ? `. Stored palettes: ${ids.join(', ')}` : ' (none is stored: a palette without a stated licence is imported from a file)'}.`);
  const file = `templates/presets/palettes/${id}.json`;
  const parsed = parseStyleLock(readFileSync(resolve(repo, file), 'utf8'), file);
  if (!parsed.ok) throw new Error(`the palette "${id}" is not a valid style lock:\n${parsed.lines.join('\n')}`);
  return parsed.value.palette;
}
