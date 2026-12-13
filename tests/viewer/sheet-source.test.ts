import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createSheetImages, sheetSource, type SheetImageDeps } from '../../apps/viewer/src/lib/sheet-source';
import { createJobTracker } from '../../apps/viewer/src/lib/server-events';
import type { AssetFileMeta, Job } from '../../apps/viewer/src/lib/types';

console.log('🧪 Checking how the viewer loads sheet images (the preview route, the job it waits for, the export file as the last resort)...\n');

const asset = (over: Partial<AssetFileMeta> = {}): AssetFileMeta => ({
  project: 'demo', subpath: 'props/crate.png', filename: 'crate.png', format: 'png', size: 1, mtime: 1000, url: '/projects/demo/assets/props/crate.png',
  width: 16, height: 16, atlas: 'props/crate.json', sheet: 'props/crate.ts', sourceMtime: 2000, engine: null, atlasInfo: null, ...over,
});
const job = (over: Partial<Job> = {}): Job => ({ id: 'job-1', command: 'export', project: 'demo', subpaths: ['props/crate'], state: 'queued', queuedAt: 't0', ...over });

// A browser in miniature: answers by URL in turn, records what was fetched, what was decoded and which object URLs are alive.
function browser(answers: Array<{ status: number; body?: unknown }>) {
  const tracker = createJobTracker();
  const log = { fetched: [] as string[], decoded: [] as string[], alive: new Set<string>(), made: 0 };
  const deps: SheetImageDeps = {
    fetch: async (url) => {
      log.fetched.push(url);
      const answer = answers[Math.min(log.fetched.length - 1, answers.length - 1)];
      return { status: answer.status, text: async () => JSON.stringify(answer.body ?? {}), blob: async () => new Blob(['png']) };
    },
    wait: (queued) => tracker.wait(queued),
    decode: async (src) => {
      log.decoded.push(src);
      return { src } as unknown as HTMLImageElement;
    },
    createObjectUrl: () => {
      const url = `blob:test/${++log.made}`;
      log.alive.add(url);
      return url;
    },
    revokeObjectUrl: (url) => void log.alive.delete(url),
  };
  return { deps, tracker, log };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

// 1. The route's URL names the project, the sheet and both modification times; the export file keeps its own URL.
{
  const url = new URL(sheetSource(asset()), 'http://localhost');
  assert.equal(url.pathname, '/__api/preview');
  assert.deepEqual(Object.fromEntries(url.searchParams), { project: 'demo', sheet: 'props/crate.ts', v: '1000-2000' }, 'a new export or a new edit of the sheet is a new URL');
  assert.equal(new URL(sheetSource(asset(), 2), 'http://localhost').searchParams.get('page'), '2', 'a later page of a trimmed sheet is named');
  assert.equal(new URL(sheetSource(asset({ sourceMtime: null })), 'http://localhost').searchParams.get('v'), '1000-0');
  assert.equal(sheetSource(asset({ sheet: null })), '/projects/demo/assets/props/crate.png?mtime=1000', 'a file with no sheet source keeps its export URL');
}

// 2. A 200 is an image from an object URL, which is given back when the image is released.
{
  const { deps, log } = browser([{ status: 200 }]);
  const loaded = await createSheetImages(deps).load(asset());
  assert.equal(loaded.from, 'preview');
  assert.ok(loaded.src.startsWith('blob:'), 'the same bytes for <img>, a CSS background and a canvas');
  assert.deepEqual(log.decoded, [loaded.src]);
  assert.equal(log.fetched.length, 1);
  loaded.release();
  assert.equal(log.alive.size, 0, 'the object URL is revoked');
}

// 3. A 202 resolves only after that job's job.finished, then asks once more.
{
  const { deps, tracker, log } = browser([{ status: 202, body: { job: job() } }, { status: 200 }]);
  let done = false;
  const pending = createSheetImages(deps).load(asset()).then((loaded) => ((done = true), loaded));
  await settle();
  assert.equal(done, false, 'the image is not there until the export has finished');
  assert.equal(log.fetched.length, 1);
  tracker.handle({ event: 'job.finished', data: { job: job({ id: 'job-9', state: 'succeeded' }) } });
  await settle();
  assert.equal(done, false, 'another job finishing changes nothing');
  tracker.handle({ event: 'job.finished', data: { job: job({ state: 'succeeded' }) } });
  const loaded = await pending;
  assert.equal(loaded.from, 'preview');
  assert.equal(log.fetched.length, 2, 'it asked again after the job');
  assert.equal(log.fetched[0], log.fetched[1]);
}

// 3b. While the export runs, the exported file stands in (a tile is not blank), and the preview replaces it when the job is done.
{
  const { deps, tracker, log } = browser([{ status: 202, body: { job: job() } }, { status: 200 }]);
  const images = createSheetImages(deps, 0);
  const held = images.acquire(asset());
  const heard: string[] = [];
  held.subscribe((shown) => heard.push(shown.from));
  await settle();
  assert.deepEqual(heard, ['export'], 'the exported file is drawn while the job runs');
  assert.equal(images.peek(asset())?.from, 'export', 'and a remount draws it at once');
  assert.deepEqual(log.decoded, ['/projects/demo/assets/props/crate.png?mtime=1000']);
  tracker.handle({ event: 'job.finished', data: { job: job({ state: 'succeeded' }) } });
  assert.equal((await held.promise).from, 'preview');
  assert.deepEqual(heard, ['export', 'preview'], 'then the preview, from the cache');
  assert.equal(images.peek(asset())?.from, 'preview');
  // Someone who holds it after that hears the preview at once, not the exported file.
  const late = images.acquire(asset());
  const lateHeard: string[] = [];
  late.subscribe((shown) => lateHeard.push(shown.from));
  assert.deepEqual(lateHeard, ['preview']);
  held.release();
  late.release();
  // A job that fails ends at the exported file without a second one drawn.
  const failed = browser([{ status: 202, body: { job: job() } }]);
  const failedImages = createSheetImages(failed.deps, 0);
  const one = failedImages.acquire(asset());
  const seen: string[] = [];
  one.subscribe((shown) => seen.push(shown.from));
  await settle();
  failed.tracker.handle({ event: 'job.finished', data: { job: job({ state: 'failed' }) } });
  await one.promise;
  assert.deepEqual(seen, ['export', 'export'], 'the exported file, then the same file as the final image');
  one.release();
}

// 4. It never asks a third time and never loops: a failed job, an answer that is still not an image, an unreadable body and a
//    server error all end at the exported file.
{
  const failed = browser([{ status: 202, body: { job: job() } }, { status: 200 }]);
  const one = createSheetImages(failed.deps).load(asset());
  await settle();
  failed.tracker.handle({ event: 'job.finished', data: { job: job({ state: 'failed', output: 'boom' }) } });
  assert.equal((await one).from, 'export', 'a job that failed leaves the exported file');
  assert.equal(failed.log.fetched.length, 1, 'and does not ask again');
  assert.equal((await one).src, '/projects/demo/assets/props/crate.png?mtime=1000');

  const drift = browser([{ status: 202, body: { job: job() } }]);
  const two = createSheetImages(drift.deps).load(asset());
  await settle();
  drift.tracker.handle({ event: 'job.finished', data: { job: job({ state: 'succeeded' }) } });
  assert.equal((await two).from, 'export', 'a second 202 is the exported file');
  assert.equal(drift.log.fetched.length, 2, 'two asks in all');

  const bad = browser([{ status: 202, body: { nope: 1 } }]);
  assert.equal((await createSheetImages(bad.deps).load(asset())).from, 'export', 'a 202 without a job is the exported file');
  for (const status of [400, 401, 403, 500, 503]) {
    const refused = browser([{ status }]);
    assert.equal((await createSheetImages(refused.deps).load(asset())).from, 'export', `a ${status} is the exported file`);
    assert.equal(refused.log.fetched.length, 1);
  }

  const lost = browser([{ status: 202, body: { job: job() } }]);
  const three = createSheetImages(lost.deps).load(asset());
  await settle();
  lost.tracker.lose('job-1', new Error('the server restarted'));
  assert.equal((await three).from, 'export', 'a job the server lost is the exported file');
}

// 5. A file with no sheet source loads its export URL and asks the server for nothing.
{
  const { deps, log } = browser([{ status: 500 }]);
  const loaded = await createSheetImages(deps).load(asset({ sheet: null, sourceMtime: null }));
  assert.equal(loaded.from, 'export');
  assert.deepEqual(log.fetched, [], 'no preview request');
  assert.deepEqual(log.decoded, ['/projects/demo/assets/props/crate.png?mtime=1000']);
}

// 6. One fetch for everyone who holds an image; the object URL goes back after the last one lets go.
{
  const { deps, log } = browser([{ status: 200 }]);
  const images = createSheetImages(deps, 0);
  const a = images.acquire(asset());
  const b = images.acquire(asset());
  const shown = await a.promise;
  assert.equal(await b.promise, shown, 'both holders get the one image');
  assert.equal(log.fetched.length, 1);
  assert.equal(images.peek(asset())?.src, shown.src, 'a remount can draw it at once');
  a.release();
  a.release();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(log.alive.size, 1, 'one holder is left: nothing is revoked');
  b.release();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(log.alive.size, 0, 'the last release gives the object URL back');
  assert.equal(images.peek(asset()), null);
  const again = images.acquire(asset());
  await again.promise;
  assert.equal(log.fetched.length, 2, 'and a later holder fetches again');
  again.release();
  // A new export (a new modification time) is another image.
  assert.notEqual(sheetSource(asset()), sheetSource(asset({ mtime: 1001 })));
}

// 7. Nothing else in the viewer builds an image source from an exported file's URL: every sheet image goes through lib/sheet-source.ts.
// (asset-menu.tsx opens the exported file in a tab: a file action. Message texts that name the file are not image sources.)
{
  const ROOT = join('apps', 'viewer', 'src');
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : /\.(ts|tsx)$/.test(entry.name) ? [join(dir, entry.name)] : []));
  const allowed = new Set([join(ROOT, 'lib', 'sheet-source.ts'), join(ROOT, 'components', 'asset-menu.tsx')]);
  const sources = [
    /\$\{[^}]*\.url\}\?/, // an export URL with a query: the old `${asset.url}?t=${asset.mtime}`
    /\bnew Image\s*\(/, // an image made by hand
    /\bsrc=\{[^}]*\basset\.url\b/, // <img src={asset.url}>
    /url\(\$\{[^}]*\basset\.url\b/, // a CSS background of an export URL
    /\bsheetUrl\b/, // the old helper of the thumbnails
    /\.src\s*=/, // an image given its source
  ];
  const offenders: string[] = [];
  for (const file of walk(ROOT)) {
    if (allowed.has(file) || file.includes(`${sep}components${sep}ui${sep}`)) continue;
    const code = readFileSync(file, 'utf8');
    for (const pattern of sources) if (pattern.test(code)) offenders.push(`${relative('.', file)}: ${pattern}`);
  }
  assert.deepEqual(offenders, [], 'sheet images are loaded through lib/sheet-source.ts alone');
}

console.log('✅ Sheet image checks passed');
