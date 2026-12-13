/**
 * `npm run cache -- clear|info <project> [--json]`: look at a project's render cache (`<project>/.diorama/cache/`,
 * apps/cli/render/cache.ts) or empty it. `clear` is the way out of a cache that has gone wrong, and the only command that
 * removes anything from it; `info` says how many sheets it holds and how many bytes of the cap they take.
 */

import { resolve } from 'node:path';
import pc from 'picocolors';
import { cacheInfoSchema, type CacheInfo } from '@diorama/schema';
import { createRenderCache } from '../render/cache.js';
import { nodeCacheStore } from '../render/node-store.js';
import { findProject, missingProject } from '../project.js';

/** Throws an Error whose message is the whole report (the dispatcher prints it as `Error: ...` and exits 1). */
function refuse(message: string, hint?: string): never {
  throw new Error(hint ? `${message}\n${hint}` : message);
}

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export async function runCache(positionals: string[], flags: Record<string, string | true>): Promise<void> {
  const [action, name] = positionals;
  if (action !== 'clear' && action !== 'info') refuse('say what to do with the cache: clear or info.', 'npm run cache -- info <project>   or   npm run cache -- clear <project>');
  if (!name) refuse('a project name is required.', `npm run cache -- ${action} <project>`);
  const root = resolve(process.cwd());
  const ref = findProject(name, root);
  if (!ref) {
    const { message, hint } = missingProject(name, root);
    refuse(message, hint);
  }

  const cache = createRenderCache(nodeCacheStore(ref.dir));
  const before = await cache.info();
  if (action === 'clear') await cache.clear();
  const info: CacheInfo = action === 'clear' ? { project: ref.name, entries: 0, bytes: 0, capBytes: before.capBytes } : { project: ref.name, ...before };

  if (flags['json']) {
    const checked = cacheInfoSchema.safeParse(info);
    if (!checked.success) refuse('the cache report does not fit its schema.');
    process.stdout.write(`${JSON.stringify({ ...info, ...(action === 'clear' ? { cleared: { entries: before.entries, bytes: before.bytes } } : {}) }, null, 2)}\n`);
    return;
  }
  if (action === 'clear') {
    console.log(pc.green(`${ref.rel}: cache emptied (${before.entries} ${before.entries === 1 ? 'entry' : 'entries'}, ${megabytes(before.bytes)}).`));
    return;
  }
  console.log(`${pc.bold(ref.rel)}: ${info.entries} cached ${info.entries === 1 ? 'sheet' : 'sheets'}, ${megabytes(info.bytes)} of ${megabytes(info.capBytes)} (.diorama/cache/). npm run cache -- clear ${ref.rel} empties it.`);
}
