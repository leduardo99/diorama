/**
 * What the tests of the agent commands share: running the CLI and npm scripts, writing a hand-made asset into a
 * project, and small images. Not a test file: tests/run.ts runs only `*.test.ts`.
 */

import { execSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs apps/cli/cli.ts in `cwd` (the repository it works in), without colors. Never throws: callers check the exit code. */
export function cli(args: string[], cwd = resolve('.')): Result {
  const result = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('apps', 'cli', 'cli.ts'), ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined } });
  return { code: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

/** Runs an npm script. Never throws: callers check the exit code. */
export function run(command: string): Result {
  try {
    const stdout = execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, stdout, stderr: '' };
  } catch (err: any) {
    return { code: err.status ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

/**
 * A hand-written asset in the project layout of `projectDir`: the definition in src/<name>.ts as a named export,
 * the sheet in sheets/<name>.ts re-exporting it (`source` is written with `export default`).
 */
export function writeAsset(projectDir: string, name: string, source: string): void {
  const id = name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
  writeFileSync(resolve(projectDir, 'src', `${name}.ts`), source.replace('export default ', `export const ${id} = `), 'utf8');
  writeFileSync(resolve(projectDir, 'sheets', `${name}.ts`), `export { ${id} as default } from '../src/${name}';\n`, 'utf8');
}

/** A fully transparent RGBA PNG of `width` x `height`. */
export function transparentPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (1 + width * 4));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** A 32 x 32 sheet: a circle, green in the preview and red in the export. */
export const badgeSource = `import { defineAsset } from '@diorama/core';
import { Polygon } from '@diorama/draw';

export default defineAsset({
  width: 32,
  height: 32,
  scale: 1,
  render({ ctx, preview }) {
    Polygon.circle(12, { cx: 16, cy: 16 }).draw(ctx, { fill: preview ? '#00ff00' : '#ff0000' });
  },
});
`;
