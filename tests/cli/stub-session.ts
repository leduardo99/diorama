/**
 * A render backend that draws with no browser and no pixel code, for the tests of what sits around a backend: the render cache,
 * the lock read-sets, the preview route. Not a test file: tests/run.ts runs only `*.test.ts`.
 *
 * The stub says it read the tokens and fields of the style lock it was told to, with the values `lockValueAt` gives over the lock
 * on disk at the moment it draws: the same values a backend that reports exact reads would give. A stub told to read nothing reports
 * `{}`, which the pipeline stamps with the whole lock, as it does for Chromium.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { encodePng } from '../../apps/cli/png.js';
import type { BackendOutput, BackendSession, RenderRequest } from '../../apps/cli/render/backend.js';
import { lockValueAt } from '../../apps/cli/render/lock-hash.js';

export interface StubOptions {
  /** The project folder the lock is read from, at the moment of every render (an absolute path, or one from the working directory). */
  projectDir: string;
  /** The read-set paths of a sheet (`props/cube.ts`): `palette.tokens.<name>`, `outline.mode`, `*` ... A sheet not listed reads nothing. */
  reads: Record<string, string[]>;
  /** Counts the renders the stub did, and which sheets. */
  counter?: { renders: number; sheets: string[] };
}

/** A two-frame sheet whose pixels follow what it read, so a render under another lock is other bytes. */
export function stubSession(options: StubOptions): BackendSession {
  return {
    async render(request: RenderRequest): Promise<BackendOutput> {
      if (options.counter) {
        options.counter.renders++;
        options.counter.sheets.push(request.sheet);
      }
      const lock: unknown = JSON.parse(readFileSync(join(options.projectDir, 'style.lock.json'), 'utf8'));
      const reads: Record<string, string> = {};
      for (const path of options.reads[request.sheet] ?? []) {
        const value = lockValueAt(lock, path);
        if (value === undefined) throw new Error(`the stub was told to read "${path}", which is no path of the lock`);
        reads[path] = value;
      }
      const seed = createHash('sha256').update(JSON.stringify([request.sheet, reads, options.counter?.renders ?? 0])).digest();
      const pixels = Buffer.alloc(4 * 2 * 4);
      for (let i = 0; i < pixels.length; i++) pixels[i] = i % 4 === 3 ? 255 : seed[i % seed.length];
      return {
        image: encodePng(4, 2, pixels),
        format: 'png',
        scale: 1,
        reads,
        meta: { width: 4, height: 2, format: 'png', quality: 100, scale: 1, background: 'transparent', frameCount: 2, frameWidth: 2, frameHeight: 2, fps: 5, directionCount: 1, directionNames: ['S'], pivot: { x: 1, y: 1 }, data: null },
      };
    },
    async close() {},
  };
}
