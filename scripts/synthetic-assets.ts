/**
 * Writes a project of N exported assets for measuring the viewer on a long list (the Phase 1 baseline, and Phase 5's
 * viewer targets): the same list every time, so memory numbers compare from one run to the next.
 *
 *   tsx scripts/synthetic-assets.ts [--count <n>] [--out <dir>]
 *
 * `--count` defaults to 1000 and `--out` to projects/bench-1000 (the viewer lists projects/ only). The project holds the
 * template's `src/theme.ts`, one shared piece in `src/`, `n` thin sheets `sheets/props/item-0001.ts`..., and for each an
 * exported pair `assets/props/item-0001.png` and `.json`, copies of the fixtures' exported `props/cube`, with the atlas's
 * `meta.project` and `meta.image` set to the new project and file. A missing export of the fixtures project is made
 * first with `npm run export -- tests/fixtures/primitives`. The output is byte-identical on every run: no clock, no
 * randomness. The folder is replaced only when a run of this script made it (it holds `.synthetic-assets`); any other
 * folder is left alone and the script stops.
 */

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { readAtlasFile } from '../apps/cli/atlas-file.js';

const ROOT = resolve(import.meta.dirname, '..');
const MARKER = '.synthetic-assets';
const FIXTURE = join(ROOT, 'tests/fixtures/primitives');

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(2);
}

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value.startsWith('--')) fail(`${name} needs a value.`);
  return value;
}
for (const arg of args) if (arg.startsWith('--') && arg !== '--count' && arg !== '--out') fail(`unknown option "${arg}". Options: --count <n>, --out <dir>.`);

const count = Number(flag('--count') ?? 1000);
if (!Number.isInteger(count) || count < 1 || count > 99999) fail('--count must be a whole number from 1 to 99999.');
const out = resolve(ROOT, flag('--out') ?? 'projects/bench-1000');
const name = basename(out);
if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) fail(`the folder name "${name}" must be lowercase letters, digits and "-" (it is the project's name).`);

if (existsSync(out)) {
  if (!existsSync(join(out, MARKER))) fail(`${out} exists and was not made by this script: it was left as it is. Move it away or pick another --out.`);
  rmSync(out, { recursive: true, force: true });
}

const cubePng = join(FIXTURE, 'assets/props/cube.png');
const cubeJson = join(FIXTURE, 'assets/props/cube.json');
if (!existsSync(cubePng) || !existsSync(cubeJson)) {
  console.error('Exporting tests/fixtures/primitives first (its props/cube is the picture of every asset) ...');
  execFileSync(process.execPath, ['--import', 'tsx', 'apps/cli/export.ts', 'tests/fixtures/primitives'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
}

const width = Math.max(4, String(count).length);
const id = (n: number) => `item-${String(n).padStart(width, '0')}`;

mkdirSync(join(out, 'src'), { recursive: true });
mkdirSync(join(out, 'sheets/props'), { recursive: true });
mkdirSync(join(out, 'assets/props'), { recursive: true });
writeFileSync(join(out, MARKER), 'Made by scripts/synthetic-assets.ts; the script replaces this folder on its next run.\n');
copyFileSync(join(ROOT, 'templates/project/src/theme.ts'), join(out, 'src/theme.ts'));
writeFileSync(
  join(out, 'src/piece.ts'),
  `/** The one drawing every synthetic sheet re-exports: a box in the first material of the theme. */

import { defineAsset } from '@diorama/core';
import { Frame3, Solid, Stage, vec3 } from '@diorama/volume';
import { CAMERA, VOLUMES } from './theme';

const PROP = { width: 96, height: 96, scale: 2, directions: 8, pivot: { x: 48, y: 72 }, data: { role: 'prop' } } as const;

export const piece = defineAsset({
  ...PROP,
  render({ ctx, facing = Math.PI / 2 }) {
    const stage = new Stage(CAMERA.at(PROP.pivot));
    stage.object().add(Solid.box(Frame3.facing(vec3(0, 0, 0), facing), 32, 32, 32), VOLUMES.cloth);
    stage.draw(ctx);
  },
});
`,
);

// Sheets first, then the images: an image is newer than the code it came from, so the viewer shows none of them as out of date.
for (let n = 1; n <= count; n++) writeFileSync(join(out, `sheets/props/${id(n)}.ts`), "export { piece as default } from '../../src/piece';\n");

const cube = readAtlasFile(cubeJson);
if (!cube.ok) throw new Error(cube.lines.join('\n'));
const atlas = cube.atlas;
const png = readFileSync(cubePng);
for (let n = 1; n <= count; n++) {
  const own = { ...atlas, meta: { ...atlas.meta, project: name, image: `${id(n)}.png` } };
  writeFileSync(join(out, `assets/props/${id(n)}.png`), png);
  writeFileSync(join(out, `assets/props/${id(n)}.json`), JSON.stringify(own, null, 2));
}

console.log(`Wrote ${count} assets to ${out} (${readdirSync(join(out, 'assets/props')).length / 2} sheets exported).`);
