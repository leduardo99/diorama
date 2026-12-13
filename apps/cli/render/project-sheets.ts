/**
 * A project's sheets as the exporter would write them, for the commands that look at an image without exporting it (`inspect`,
 * `contact`, `check`): the project's own `scale` and `format` apply, the backend of its art direction draws, and the render cache
 * (apps/cli/render/cache.ts) answers first, so a sheet nothing changed in costs no drawing. One opener serves any number of
 * sheets with one backend, and `close` stops it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatIssues, parseJson, projectConfigSchema, renderRequestSchema, validate, type ProjectConfig } from '@diorama/schema';
import { backendFor, directionOf } from '../directions.js';
import type { ProjectRef } from '../project.js';
import { SheetError } from './backend.js';
import { createRenderCache } from './cache.js';
import { createKeyer } from './key.js';
import { createLockStamp } from './lock-hash.js';
import { nodeCacheStore, nodeSourceReader } from './node-store.js';
import { lazySession, renderSheet, type RenderedSheet } from './render-sheet.js';

/** A project's renderer: `render('props/crate.ts')` draws or serves one sheet; `close` ends the backend. */
export interface ProjectRenderer {
  render(sheet: string): Promise<RenderedSheet>;
  close(): Promise<void>;
}

/** Opens a renderer for a project. Throws a `SheetError` when its `diorama.config.json` does not fit the schema. Nothing starts until the first render. */
export async function openProjectRenderer(ref: ProjectRef, rootDir: string): Promise<ProjectRenderer> {
  let config: ProjectConfig = {};
  const configFile = join(ref.dir, 'diorama.config.json');
  if (existsSync(configFile)) {
    const parsed = parseJson(readFileSync(configFile, 'utf8'), projectConfigSchema, `${ref.rel}/diorama.config.json`);
    if (!parsed.ok) throw new SheetError(parsed.lines.join('\n'));
    config = parsed.value;
  }
  const backend = backendFor(directionOf(ref), { rootDir });
  const sources = nodeSourceReader(rootDir);
  const session = lazySession(() => backend.open({ dir: ref.rel, name: ref.name }));
  const caching = {
    cache: createRenderCache(nodeCacheStore(ref.dir)),
    keyer: createKeyer({ read: sources.read, list: sources.list, projectDir: ref.rel, backend: { id: backend.id, version: await backend.version() } }),
  };
  const lock = createLockStamp(sources.read, sources.list, ref.rel);
  return {
    async render(sheet) {
      const checked = validate({
        project: ref.name,
        sheet,
        options: { ...(config.scale ? { scale: Number(config.scale) } : {}), ...(config.format ? { format: config.format } : {}), mockup: false, trim: false, noJson: false },
      }, renderRequestSchema);
      if (!checked.ok) throw new SheetError(`the project's export options do not fit the render request:\n${formatIssues(`${ref.rel}/diorama.config.json`, checked.issues).join('\n')}`);
      return renderSheet(session, checked.value, caching, lock);
    },
    async close() {
      await session.close().catch(() => {});
      await backend.close();
    },
  };
}
