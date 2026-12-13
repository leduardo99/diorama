/**
 * The viewer's JSON, strictly: what the server sends over Server-Sent Events (`GET /__api/events`) and what the viewer
 * keeps in the browser's storage. The events' shape is the server's contract (`apps/server/src/contract.ts`,
 * `ServerEvent`); `tests/engine/schema.test.ts` holds the two to each other both ways, so neither can drift.
 */

import { z } from 'zod';

const str = z.string();

const jobCommand = z.enum(['new-project', 'new-asset', 'new-kit', 'new-outfit-character', 'new-scene', 'gear-items', 'export', 'example']);
const jobState = z.enum(['queued', 'running', 'succeeded', 'failed']);

const jobProgress = z.strictObject({ done: z.number(), total: z.number(), current: str.optional() });

const job = z.strictObject({
  id: str,
  command: jobCommand,
  project: str,
  subpaths: z.array(str),
  state: jobState,
  queuedAt: str,
  startedAt: str.optional(),
  finishedAt: str.optional(),
  progress: jobProgress.optional(),
  output: str.optional(),
});

/** What `GET /__api/preview` answers with a 202: the export job it queued because the render cache had no current image. */
export const previewQueuedSchema = z.strictObject({ job });

/** One event of the server's stream as the viewer reads it: `{ event, data }`, `event` being the SSE message's name. */
export const serverEventSchema = z.discriminatedUnion('event', [
  z.strictObject({ event: z.literal('job.queued'), data: z.strictObject({ job }) }),
  z.strictObject({ event: z.literal('job.started'), data: z.strictObject({ job }) }),
  z.strictObject({ event: z.literal('job.progress'), data: z.strictObject({ id: str, progress: jobProgress }) }),
  z.strictObject({ event: z.literal('job.finished'), data: z.strictObject({ job }) }),
  z.strictObject({ event: z.literal('catalog.changed'), data: z.strictObject({ projects: z.array(str) }) }),
  z.strictObject({ event: z.literal('example.changed'), data: z.strictObject({ running: z.boolean(), startedAt: str.optional() }) }),
]);

/** The playground's recent list: the keys of the pieces placed last, newest first. */
export const recentListSchema = z.array(str);
