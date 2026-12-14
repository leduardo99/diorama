/**
 * The Chromium backend: the export Diorama always had, behind the `RenderBackend` interface (REND-01). A sheet's module
 * is imported into `apps/cli/runner.html` in headless Chromium, drawn, and the sheet's root element is shot to PNG (or
 * JPEG) bytes, which come back to the pipeline instead of going to a file. Group sheets (`--grid`, `--compact`) and
 * review renders (`--mockup`) are options of the same backend (D-40).
 *
 * Vite and Chromium start on the first `open` and not before, so a run that finds nothing to render (no sheets, or none
 * out of date) never pays for them, and a backend that needs no browser can sit beside this one. One server and one
 * browser are shared by every session; each session (an export lane) keeps its own pages.
 */

import type { Browser, BrowserContext, Page } from 'playwright';
import type { ViteDevServer } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pc from 'picocolors';
import { serverOn } from '../../dev-server.js';
import { launchBrowser } from '../browser.js';
import { PLAYWRIGHT_MANIFEST, chromiumRevisionOf, platformOf } from '../versions.js';
import {
  SheetError,
  type BackendOutput, type BackendProject, type BackendSession, type GroupMeta, type ImageFormat, type RenderBackend,
  type RenderGroupRequest, type RenderRequest, type SheetMeta,
} from '../backend.js';

export interface ChromiumOptions {
  /** The repository root: Vite serves it, and a sheet's `dir` is relative to it. Default: the current folder. */
  rootDir?: string;
  /** Use this running dev server instead of the viewer's or one of our own (`--server`). */
  serverUrl?: string;
}

/** The backend, with what the exporter prints about its start. */
export interface ChromiumBackend extends RenderBackend {
  readonly id: 'chromium';
  /** Whether Vite and Chromium have been started (false until the first `open`). */
  readonly started: boolean;
  /** How long each took to start, in ms; 0 until the first `open`. They start side by side. */
  readonly timings: { server: number; browser: number };
}

/**
 * The viewport a sheet renders in at the default scale; at any other scale it renders in a viewport of its own size.
 * Both are what the exporter used when it opened a page per sheet, so its output stays the same byte for byte.
 * The screenshot is taken after the viewport is resized to the sheet.
 */
const DEFAULT_VIEWPORT = { width: 800, height: 600 };
/** Importing a sheet (and, in a new page, the engine and the project's code it reaches). */
const DECLARE_TIMEOUT_MS = 30_000;
/** Rendering a sheet once it is imported. */
const RENDER_TIMEOUT_MS = 45_000;

/** A call into the page that did not come back in time: the page is closed, and the sheet is not tried again. */
class HungPageError extends Error {}

/**
 * The page went away under a call (Playwright's errors): closed, crashed, or reloaded, which Vite does when it
 * re-optimizes its dependencies. The sheet gets one more try in a fresh page.
 */
const isBrokenPage = (err: unknown) =>
  !(err instanceof SheetError) && !(err instanceof HungPageError) &&
  /Target (page, context or browser )?(has been )?closed|Target crashed|Page crashed|Execution context was destroyed|frame was detached|navigation/i.test(String((err as Error)?.message ?? err));

async function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  promise.catch(() => {}); // the page is closed after a timeout, which rejects the call that hung
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new HungPageError(`${what} timed out after ${ms / 1000} s`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function ensureServer(rootDir: string, preferredUrl?: string): Promise<{ origin: string; stop: () => Promise<void> }> {
  if (preferredUrl) {
    return { origin: preferredUrl.replace(/\/$/, ''), stop: async () => {} };
  }

  // Reuse the viewer's dev server only when it is this checkout's: whatever else answers on its port (another program,
  // or the viewer of another clone or an older tool) would render other code.
  const viewer = await serverOn(5173, rootDir);
  if (viewer.kind === 'ours') return { origin: 'http://127.0.0.1:5173', stop: async () => {} };
  if (viewer.kind !== 'none') {
    const who = viewer.kind === 'diorama' ? `the viewer of another checkout (${viewer.root})` : 'another program';
    console.error(pc.dim(`  Port 5173 is ${who}: exporting with a server of its own.`));
  }

  // Loaded here and not at the top of the file: a command that never renders never loads Vite (REND-07).
  const { createServer } = await import('vite');
  const server: ViteDevServer = await createServer({
    root: rootDir,
    // The exporter's own server has no API and no token: the runner pages never call it (vite.config.ts, mode 'export').
    mode: 'export',
    server: {
      port: 5199,
      host: '127.0.0.1',
      strictPort: false,
    },
    logLevel: 'silent',
  });

  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 5199;
  const origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    stop: async () => {
      await server.close();
    },
  };
}

/** One open apps/cli/runner.html at one device scale (a property of the browser context, so one context each). */
interface RunnerPage {
  scale: number;
  context: BrowserContext;
  page: Page;
}

/**
 * One export lane: it renders its sheets one after another in pages that stay open, one per device scale it meets,
 * instead of opening a page per sheet. Each lane has browser contexts of its own, so lanes never share a renderer.
 * After a failure the lane closes its pages; the next sheet opens fresh ones.
 */
class RunnerLane {
  private pages = new Map<number, Promise<RunnerPage>>();
  /** The scale of the last sheet: the page its next sheet is imported in first (a folder's sheets share one). */
  lastScale: number;

  constructor(private browser: Browser, private runnerUrl: string, defaultScale: number) {
    this.lastScale = defaultScale;
  }

  page(scale: number): Promise<RunnerPage> {
    let pending = this.pages.get(scale);
    if (!pending) {
      const opening = this.open(scale);
      opening.catch(() => {
        if (this.pages.get(scale) === opening) this.pages.delete(scale);
      });
      this.pages.set(scale, opening);
      pending = opening;
    }
    return pending;
  }

  private async open(scale: number): Promise<RunnerPage> {
    const context = await this.browser.newContext({ deviceScaleFactor: scale, viewport: DEFAULT_VIEWPORT });
    try {
      const page = await context.newPage();
      await page.goto(this.runnerUrl, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__ASSET_RUNNER__ !== undefined, null, { timeout: DECLARE_TIMEOUT_MS });
      return { scale, context, page };
    } catch (err) {
      await context.close().catch(() => {});
      throw err;
    }
  }

  async reset(): Promise<void> {
    const open = [...this.pages.values()];
    this.pages.clear();
    await Promise.all(open.map((pending) => pending.then((runner) => runner.context.close(), () => {}).catch(() => {})));
  }
}

/** The server and the browser every session of a backend shares. */
interface Started {
  browser: Browser;
  origin: string;
  stop: () => Promise<void>;
}

class ChromiumSession implements BackendSession {
  private lane: RunnerLane | undefined;

  constructor(private shared: Started, private project: BackendProject) {}

  /**
   * Renders one sheet. Any failure closes the lane's pages, since a failed render may leave the engine's state half-way:
   * the next sheet opens fresh ones. A page that broke under the sheet (closed, crashed, reloaded by Vite) gets it one
   * more try.
   */
  async render(request: RenderRequest): Promise<BackendOutput> {
    try {
      return await this.renderOnce(request);
    } catch (firstErr) {
      await this.lane?.reset();
      if (!isBrokenPage(firstErr)) throw firstErr;
      console.log(pc.dim(`  ↻ ${request.sheet.replace(/\.(ts|js)$/, '')}: the page broke (${String((firstErr as Error)?.message ?? firstErr).split('\n')[0]}); trying again in a fresh one`));
      await new Promise((r) => setTimeout(r, 400));
      try {
        return await this.renderOnce(request);
      } catch (retryErr) {
        await this.lane?.reset();
        throw retryErr;
      }
    }
  }

  private async renderOnce(request: RenderRequest): Promise<BackendOutput> {
    const options = request.options;
    const defaultScale = options.scale || 1;
    const sheet = { dir: this.project.dir, file: request.sheet };
    const lane = (this.lane ??= new RunnerLane(this.shared.browser, `${this.shared.origin}/apps/cli/runner.html`, defaultScale));

    // 1. What the sheet declares (its scale and size), read in the page of the last sheet's scale.
    let runner = await lane.page(lane.lastScale);
    const declaredResult = await withTimeout(
      runner.page.evaluate((req) => window.__ASSET_RUNNER__!.declare(req), sheet),
      DECLARE_TIMEOUT_MS,
      'importing the sheet'
    );
    if (declaredResult.error !== undefined) throw new SheetError(declaredResult.error);
    const declared = declaredResult.declared!;

    // 2. Render at the device scale it exports at (a page of that scale), in the viewport of DEFAULT_VIEWPORT's rule.
    const finalScale = options.scale || declared.scale;
    if (finalScale !== runner.scale) runner = await lane.page(finalScale);
    lane.lastScale = finalScale;
    const page = runner.page;
    const sheetViewport = {
      width: Math.max(100, Math.ceil(declared.totalWidth)),
      height: Math.max(100, Math.ceil(declared.totalHeight)),
    };
    await page.setViewportSize(finalScale === defaultScale ? DEFAULT_VIEWPORT : sheetViewport);

    const rendered = await withTimeout(
      page.evaluate((req) => window.__ASSET_RUNNER__!.render(req), { project: request.project, ...sheet, preview: Boolean(options.mockup), scale: finalScale }),
      RENDER_TIMEOUT_MS,
      'rendering the sheet'
    );
    if (rendered.error !== undefined) throw new SheetError(rendered.error);
    const meta = rendered.metadata;
    if (!meta) {
      throw new SheetError('Failed to retrieve asset metadata from runner');
    }

    // 3. Shoot the sheet's root at its own size: the bytes go back to the pipeline, never to a file.
    const format: ImageFormat = options.format || meta.format || 'png';
    await page.setViewportSize({
      width: Math.max(100, Math.ceil(meta.width)),
      height: Math.max(100, Math.ceil(meta.height)),
    });
    const image = await page.locator('#asset-root').screenshot({
      type: format === 'jpeg' ? 'jpeg' : 'png',
      quality: format === 'jpeg' ? (meta.quality ?? 90) : undefined,
      omitBackground: meta.background === 'transparent',
      scale: 'device',
    });

    return { image, format, scale: finalScale, meta, reads: {} };
  }

  async renderGroup(request: RenderGroupRequest): Promise<BackendOutput<GroupMeta>> {
    const gap = request.gap ?? 0;
    const scale = request.scale ?? 1;
    const format: ImageFormat = request.format ?? 'png';

    const mockupParam = request.mockup ? '&preview=true' : '';
    const colsParam = request.cols ? `&cols=${encodeURIComponent(String(request.cols))}` : '';
    const scaleParam = `&scale=${encodeURIComponent(String(scale))}`;
    const runnerUrl = `${this.shared.origin}/apps/cli/sheet-runner.html?project=${encodeURIComponent(
      request.project
    )}&dir=${encodeURIComponent(this.project.dir)}&mode=${encodeURIComponent(request.layout)}&gap=${encodeURIComponent(String(gap))}${colsParam}&files=${encodeURIComponent(
      JSON.stringify(request.sheets)
    )}${mockupParam}${scaleParam}`;

    const context = await this.shared.browser.newContext({
      deviceScaleFactor: scale,
      viewport: { width: 1200, height: 1200 },
    });

    const page = await context.newPage();

    try {
      await page.goto(runnerUrl, { waitUntil: 'networkidle' });

      await page.waitForFunction(
        () => window.__SHEET_READY__ === true || window.__SHEET_ERROR__ !== null,
        null,
        { timeout: 25000 }
      );

      const sheetError = await page.evaluate(() => window.__SHEET_ERROR__);
      if (sheetError) {
        throw new Error(sheetError);
      }

      const meta = await page.evaluate(() => window.__SHEET_METADATA__);
      if (!meta) {
        throw new Error('Failed to retrieve sheet metadata from runner');
      }

      await page.setViewportSize({
        width: Math.max(100, Math.ceil(meta.width)),
        height: Math.max(100, Math.ceil(meta.height)),
      });

      const image = await page.locator('#sheet-root').screenshot({
        type: format === 'jpeg' ? 'jpeg' : 'png',
        omitBackground: format !== 'jpeg',
        scale: 'device',
      });

      return { image, format, scale, meta, reads: {} };
    } finally {
      await page.close().catch(() => {});
      await context.close().catch(() => {});
    }
  }

  async close(): Promise<void> {
    await this.lane?.reset();
  }
}

/**
 * The Chromium revision this Playwright launches, read from its manifest: no browser is started to ask, and Playwright is not
 * loaded (the file is read from the repository, where `check` and `inspect` look for it too, and only a layout that keeps it
 * elsewhere asks Node to find the package).
 */
function bundledChromium(rootDir: string): string | null {
  try {
    const here = resolve(rootDir, PLAYWRIGHT_MANIFEST);
    const file = existsSync(here) ? here : fileURLToPath(new URL('browsers.json', import.meta.resolve('playwright-core')));
    return chromiumRevisionOf(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The Chromium backend. Nothing starts until the first `open`. */
export function chromiumBackend(options: ChromiumOptions = {}): ChromiumBackend {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  let starting: Promise<Started> | undefined;
  let launched: Browser | undefined;
  const timings = { server: 0, browser: 0 };

  /** The server and the browser start side by side: neither needs the other to start, only to render. */
  const start = async (): Promise<Started> => {
    const serverStart = Date.now();
    const browserStart = Date.now();
    const server = ensureServer(rootDir, options.serverUrl).then((s) => { timings.server = Date.now() - serverStart; return s; });
    // Playwright is loaded here too, and the browser is fetched first when it is not installed (apps/cli/render/browser.ts).
    const browser = import('playwright').then(({ chromium }) => launchBrowser(
      () => chromium.launch({ headless: true, args: ['--enable-webgl', '--font-render-hinting=medium'] }),
      () => chromium.executablePath(),
    )).then((b) => { launched = b; timings.browser = Date.now() - browserStart; return b; });
    const [serverResult, browserResult] = await Promise.allSettled([server, browser]);
    if (serverResult.status === 'rejected' || browserResult.status === 'rejected') {
      if (browserResult.status === 'fulfilled') await browserResult.value.close().catch(() => {});
      if (serverResult.status === 'fulfilled') await serverResult.value.stop().catch(() => {});
      throw serverResult.status === 'rejected' ? serverResult.reason : (browserResult as PromiseRejectedResult).reason;
    }
    return { browser: browserResult.value, origin: serverResult.value.origin, stop: serverResult.value.stop };
  };

  return {
    id: 'chromium',
    get started() {
      return starting !== undefined;
    },
    timings,
    async version() {
      // Chromium draws a little differently on each platform, so the platform is part of what a cached image was drawn by.
      const platform = platformOf(process);
      const bundled = bundledChromium(rootDir);
      if (bundled) return `${bundled} on ${platform}`;
      starting ??= start();
      return `chromium ${(await starting).browser.version()} on ${platform}`;
    },
    async open(project) {
      starting ??= start();
      return new ChromiumSession(await starting, project);
    },
    async close() {
      const pending = starting;
      starting = undefined;
      if (!pending) return;
      const shared = await pending.catch(() => undefined);
      await (shared?.browser ?? launched)?.close().catch(() => {});
      await shared?.stop().catch(() => {});
    },
  };
}

declare global {
  interface Window {
    /** The calls of apps/cli/runner.html, made once per sheet in a page that stays open. */
    __ASSET_RUNNER__?: {
      declare(request: { dir: string; file: string }): Promise<{ declared?: DeclaredSize; error?: string }>;
      render(request: { project: string; dir: string; file: string; preview: boolean; scale: number }): Promise<{ metadata?: SheetMeta; error?: string }>;
    };
    __ASSET_READY__?: boolean;
    __ASSET_ERROR__?: string | null;
    __ASSET_METADATA__?: SheetMeta | null;

    __SHEET_READY__?: boolean;
    __SHEET_ERROR__?: string | null;
    __SHEET_METADATA__?: GroupMeta | null;
  }
}

/** What apps/cli/runner.html reads from a sheet before it renders it: the cell, the frames and directions, the scale. */
interface DeclaredSize {
  width: number;
  height: number;
  scale: number;
  frameCount: number;
  directionCount: number;
  totalWidth: number;
  totalHeight: number;
}
