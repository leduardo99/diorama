/**
 * The Chromium backend: the export Diorama always had, behind the `RenderBackend` interface (REND-01). A sheet's module
 * is imported into `apps/cli/runner.html` in headless Chromium, drawn, and the sheet's root element is shot to PNG (or
 * JPEG) bytes, which come back to the pipeline instead of going to a file. Group sheets (`--grid`, `--compact`) and
 * review renders (`--mockup`) are options of the same backend (D-40).
 *
 * No server runs (REND-03, D-28). The pages open at `http://diorama.render/`, a name that never resolves, and every request
 * of a page is answered by Playwright's request routing: the runner pages and the sheets come from apps/cli/render/bundle.ts
 * (esbuild bundles made in memory), a project's resources come from the repository's files, and anything else is refused.
 *
 * The bundler and Chromium start on the first `open` and not before, so a run that finds nothing to render (no sheets, or none
 * out of date) never pays for them, and a backend that needs no browser can sit beside this one. One bundler and one
 * browser are shared by every session; each session (an export lane) keeps its own pages.
 */

import type { Browser, BrowserContext, Page, Route } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import pc from 'picocolors';
import { launchBrowser } from '../browser.js';
import type { Bundler } from '../bundle.js';
import { PLAYWRIGHT_MANIFEST, chromiumRevisionOf, platformOf } from '../versions.js';
import {
  SheetError,
  type BackendOutput, type BackendProject, type BackendSession, type GroupMeta, type ImageFormat, type MapsWanted, type RenderBackend,
  type RenderContext, type RenderGroupRequest, type RenderRequest, type SheetMeta,
} from '../backend.js';

export interface ChromiumOptions {
  /** The repository root: the sheets are bundled and the resources read from it, and a sheet's `dir` is relative to it. Default: the current folder. */
  rootDir?: string;
  /** Ignored: the export has no dev server any more (`--server` is still read and says so). */
  serverUrl?: string;
}

/** The backend, with what the exporter prints about its start. */
export interface ChromiumBackend extends RenderBackend {
  readonly id: 'chromium';
  /** Whether the bundler and Chromium have been started (false until the first `open`). */
  readonly started: boolean;
  /** How long each took to start, in ms; 0 until the first `open`. `server` is the bundler's (esbuild loaded, the runner pages bundled). They start side by side. */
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
 * The page went away under a call (Playwright's errors): closed, crashed or reloaded. The sheet gets one more try in a fresh page.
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

/** The name the pages open at: it never resolves, so a request that reaches the network cannot be answered. */
const ORIGIN = 'http://diorama.render';
/** The runner pages and where each one's bundled script is served from. */
const RUNNER_PAGES: Record<string, string> = {
  '/apps/cli/runner.html': '/__diorama/runner.js',
  '/apps/cli/sheet-runner.html': '/__diorama/sheet-runner.js',
};
const CODE = /\.[cm]?[jt]sx?$/;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

/** A URL path as a list of plain names from the repository root, or null when it could leave it (or reach a hidden folder or `node_modules`). */
function plainPath(pathname: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\\') || decoded.includes('\0')) return null;
  const names = decoded.split('/').slice(1);
  if (names.length === 0 || names.some((name) => name === '' || name.startsWith('.') || name === 'node_modules')) return null;
  return names;
}

/**
 * Answers every request of a page of project `projectDir` (T-03-24): the runner pages and their scripts, the project's
 * sheets as bundles, and the files under the repository root. A path that leaves the root, or any other host, gets nothing.
 */
function router(rootDir: string, bundler: Bundler, projectDir: string): (route: Route) => Promise<void> {
  const root = resolve(rootDir);
  const realRoot = realpath(root);
  const script = (code: string) => ({ status: 200, contentType: TYPES['.js'], body: code });
  const gone = { status: 404, contentType: TYPES['.txt'], body: 'Not found' };

  return async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    try {
      if (url.origin !== ORIGIN || request.method() !== 'GET') return await route.abort('blockedbyclient');
      const names = plainPath(url.pathname);
      if (!names) return await route.fulfill(gone);
      const rel = names.join('/');

      const page = RUNNER_PAGES[`/${rel}`];
      if (page) {
        const { html } = await bundler.bundleRunnerPage(rel, page);
        return await route.fulfill({ status: 200, contentType: TYPES['.html'], body: html });
      }
      const runnerScript = Object.entries(RUNNER_PAGES).find(([, scriptUrl]) => scriptUrl === `/${rel}`);
      if (runnerScript) return await route.fulfill(script((await bundler.bundleRunnerPage(runnerScript[0].slice(1), runnerScript[1])).script));

      if (`/${rel}`.startsWith(bundler.vendorUrl)) {
        const code = await bundler.vendorFile(rel.slice(bundler.vendorUrl.length - 1));
        return await route.fulfill(code === null ? gone : script(code));
      }

      if (CODE.test(rel)) {
        // Only the project's own sheets are code a page may ask for: everything they import is already inside their bundle.
        if (!rel.startsWith(`${projectDir}/sheets/`)) return await route.fulfill(gone);
        try {
          return await route.fulfill(script((await bundler.bundleSheet(projectDir, rel)).code));
        } catch (error) {
          // The page's `import()` rejects with the build's own message, as it did when Vite could not compile a sheet.
          return await route.fulfill(script(`throw new Error(${JSON.stringify(String((error as Error)?.message ?? error))});`));
        }
      }

      const file = resolve(root, ...names);
      const real = await realpath(file).catch(() => null);
      const inside = (path: string, base: string) => path === base || path.startsWith(base + sep);
      if (!real || !inside(file, root) || !inside(real, await realRoot)) return await route.fulfill(gone);
      return await route.fulfill({ status: 200, contentType: TYPES[extname(real).toLowerCase()] ?? 'application/octet-stream', body: await readFile(real) });
    } catch {
      // The page was closed under the request, or the file is gone: nothing to answer to, or a 404.
      await route.fulfill(gone).catch(() => {});
    }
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

  constructor(private browser: Browser, private runnerUrl: string, private answer: (route: Route) => Promise<void>, defaultScale: number) {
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
      await context.route('**/*', this.answer);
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

/** The bundler and the browser every session of a backend shares. */
interface Started {
  browser: Browser;
  bundler: Bundler;
  rootDir: string;
}

class ChromiumSession implements BackendSession {
  private lane: RunnerLane | undefined;

  private answer: (route: Route) => Promise<void>;

  constructor(private shared: Started, private project: BackendProject) {
    this.answer = router(shared.rootDir, shared.bundler, project.dir);
  }

  /**
   * Renders one sheet. Any failure closes the lane's pages, since a failed render may leave the engine's state half-way:
   * the next sheet opens fresh ones. A page that broke under the sheet (closed, crashed) gets it one
   * more try.
   */
  async render(request: RenderRequest, context: RenderContext = {}): Promise<BackendOutput> {
    try {
      return await this.renderOnce(request, context);
    } catch (firstErr) {
      await this.lane?.reset();
      if (!isBrokenPage(firstErr)) throw firstErr;
      console.log(pc.dim(`  ↻ ${request.sheet.replace(/\.(ts|js)$/, '')}: the page broke (${String((firstErr as Error)?.message ?? firstErr).split('\n')[0]}); trying again in a fresh one`));
      await new Promise((r) => setTimeout(r, 400));
      try {
        return await this.renderOnce(request, context);
      } catch (retryErr) {
        await this.lane?.reset();
        throw retryErr;
      }
    }
  }

  private async renderOnce(request: RenderRequest, context: RenderContext): Promise<BackendOutput> {
    const options = request.options;
    const defaultScale = options.scale || 1;
    const sheet = { dir: this.project.dir, file: request.sheet };
    const lane = (this.lane ??= new RunnerLane(this.shared.browser, `${ORIGIN}/apps/cli/runner.html`, this.answer, defaultScale));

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
      page.evaluate((req) => window.__ASSET_RUNNER__!.render(req), { project: request.project, ...sheet, preview: Boolean(options.mockup), scale: finalScale, lockMaps: context.maps }),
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

    // 4. A sheet that carries a normal map is drawn again with the pass set (D-13): the same pieces, so the map has the picture's depth, occlusion and size. The pixels are
    // data, so the shot has no background and is taken at the picture's own size and device scale.
    let normal: Uint8Array | undefined;
    if (meta.maps?.normal && !options.mockup && format === 'png') {
      const again = await withTimeout(
        page.evaluate((req) => window.__ASSET_RUNNER__!.render(req), { project: request.project, ...sheet, preview: false, scale: finalScale, pass: 'normal' as const, lockMaps: context.maps }),
        RENDER_TIMEOUT_MS,
        'rendering the normal map',
      );
      if (again.error !== undefined) throw new SheetError(again.error);
      normal = await page.locator('#asset-root').screenshot({ type: 'png', omitBackground: true, scale: 'device' });
    }

    return { image, format, scale: finalScale, meta, reads: {}, ...(normal ? { normal } : {}) };
  }

  async renderGroup(request: RenderGroupRequest): Promise<BackendOutput<GroupMeta>> {
    const gap = request.gap ?? 0;
    const scale = request.scale ?? 1;
    const format: ImageFormat = request.format ?? 'png';

    const mockupParam = request.mockup ? '&preview=true' : '';
    const colsParam = request.cols ? `&cols=${encodeURIComponent(String(request.cols))}` : '';
    const scaleParam = `&scale=${encodeURIComponent(String(scale))}`;
    const runnerUrl = `${ORIGIN}/apps/cli/sheet-runner.html?project=${encodeURIComponent(
      request.project
    )}&dir=${encodeURIComponent(this.project.dir)}&mode=${encodeURIComponent(request.layout)}&gap=${encodeURIComponent(String(gap))}${colsParam}&files=${encodeURIComponent(
      JSON.stringify(request.sheets)
    )}${mockupParam}${scaleParam}`;

    const context = await this.shared.browser.newContext({
      deviceScaleFactor: scale,
      viewport: { width: 1200, height: 1200 },
    });

    try {
      await context.route('**/*', this.answer);
      const page = await context.newPage();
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

  /** The bundler and the browser start side by side: neither needs the other to start, only to render. */
  const start = async (): Promise<Started> => {
    if (options.serverUrl) console.error(pc.dim('  The export runs no dev server any more: the server given is not used.'));
    const bundlerStart = Date.now();
    const browserStart = Date.now();
    const bundler = (async () => {
      const { createBundler } = await import('../bundle.js');
      const made = createBundler(rootDir);
      // The runner pages are what every page asks for first: built now, they are ready when the browser is.
      await made.ready();
      await Promise.all(Object.entries(RUNNER_PAGES).map(([page, script]) => made.bundleRunnerPage(page.slice(1), script)));
      timings.server = Date.now() - bundlerStart;
      return made;
    })();
    // Playwright is loaded here, and the browser is fetched first when it is not installed (apps/cli/render/browser.ts).
    const browser = import('playwright').then(({ chromium }) => launchBrowser(
      () => chromium.launch({ headless: true, args: ['--enable-webgl', '--font-render-hinting=medium'] }),
      () => chromium.executablePath(),
    )).then((b) => { launched = b; timings.browser = Date.now() - browserStart; return b; });
    const [bundlerResult, browserResult] = await Promise.allSettled([bundler, browser]);
    if (bundlerResult.status === 'rejected' || browserResult.status === 'rejected') {
      if (browserResult.status === 'fulfilled') await browserResult.value.close().catch(() => {});
      throw bundlerResult.status === 'rejected' ? bundlerResult.reason : (browserResult as PromiseRejectedResult).reason;
    }
    return { browser: browserResult.value, bundler: bundlerResult.value, rootDir };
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
    },
  };
}

declare global {
  interface Window {
    /** The calls of apps/cli/runner.html, made once per sheet in a page that stays open. */
    __ASSET_RUNNER__?: {
      declare(request: { dir: string; file: string }): Promise<{ declared?: DeclaredSize; error?: string }>;
      render(request: { project: string; dir: string; file: string; preview: boolean; scale: number; pass?: 'color' | 'normal' | 'id'; lockMaps?: MapsWanted }): Promise<{ metadata?: SheetMeta; error?: string }>;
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
