/**
 * Runs in a child process of `npm run style-lock -- init <project> --from-theme` (apps/cli/commands/style-lock.ts): imports the
 * project's real `src/theme.ts` with tsx, so the values are the ones its code builds, and prints what the migration needs as
 * JSON on stdout. Arguments: the absolute path of the theme, and the absolute path of the project's `src/space.ts`.
 */

import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [themePath, spacePath] = process.argv.slice(2);
const theme = (await import(pathToFileURL(themePath).href)) as Record<string, unknown>;
const space = spacePath && existsSync(spacePath) ? ((await import(pathToFileURL(spacePath).href)) as Record<string, unknown>) : {};
const camera = theme.CAMERA as { tilt?: number; heightBoost?: number } | undefined;

process.stdout.write(
  JSON.stringify({
    palettes: theme.PALETTES ?? null,
    ramps: theme.RAMPS ?? null,
    camera: camera && typeof camera.tilt === 'number' ? { tilt: camera.tilt, heightBoost: camera.heightBoost } : null,
    characterHeight: typeof space.CHARACTER_HEIGHT === 'number' ? space.CHARACTER_HEIGHT : null,
  }),
);
