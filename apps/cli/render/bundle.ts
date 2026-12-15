/**
 * The bundler of the Chromium backend (REND-03, D-28): what Vite did for the export without Vite. A sheet and everything it
 * imports (the project's code, the `@diorama/*` packages, `paper`) become one ES module in memory, which the backend hands
 * to the page by request routing (apps/cli/render/backends/chromium.ts). Nothing is written to disk and nothing listens on
 * a port.
 *
 * A bundle is keyed by the sheet's import closure (apps/cli/render/closure.ts): the sha256 of every local file it reaches.
 * The key is read from the disk on every call, so a file edited between two calls is a different key and a new bundle, and
 * a file the sheet does not reach changes nothing. The cache keeps bundles by key for the lifetime of the bundler (one
 * export), so the page that asks twice for a sheet (to read its size, then to draw it) pays for one build. Code outside the
 * closure (the engine packages) is not in the key: it does not change during a run, and the render cache has its own engine
 * hash (apps/cli/render/engine-hash.ts).
 *
 * The engine is not in every bundle. A dev server loaded each package once per page and every sheet shared it, so the engine's
 * code is built once per run, as a few shared files (`vendor`): every workspace package of `packages/`, split into chunks they
 * share. A sheet imports them by URL (`/__diorama/vendor/<specifier>.js`), the page loads each once and keeps it, as before.
 * Bundling the engine into every sheet made each sheet pay for parsing it again and took the export from 12 s to 20 s.
 *
 * The runner pages (apps/cli/runner.html, apps/cli/sheet-runner.html) carry their script inline, with bare imports a browser
 * cannot resolve. `bundleRunnerPage` builds that script the same way and gives the page back with a `src` in its place, so
 * the same files still open in a Vite server by hand.
 */

import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { build, formatMessages, version as esbuildVersion, type BuildFailure, type Plugin } from 'esbuild';
import { sha256 } from '../hashing.js';
import { createClosureReader } from './closure.js';
import { nodeSourceReader } from './node-store.js';

/** A bundled sheet: its closure key and the module's code. */
export interface Bundle {
  key: string;
  code: string;
}

/** Where a page asks for the shared engine files, and the prefix of the specifier of each (`/__diorama/vendor/@diorama/draw.js`). */
const VENDOR_URL = '/__diorama/vendor/';

export interface Bundler {
  /** Where a page asks for the shared engine files. */
  readonly vendorUrl: string;
  /** Builds the shared engine files, once. Resolves when `vendorFile` can answer. */
  ready(): Promise<void>;
  /** A shared engine file by its path under `VENDOR_URL`, or null when there is none. */
  vendorFile(path: string): Promise<string | null>;
  /** The sheet at `sheetPath` of the project in `projectDir` (both from the repository root) as one ES module. A source that does not build throws a `BundleError`. */
  bundleSheet(projectDir: string, sheetPath: string): Promise<Bundle>;
  /** A runner page with its inline module script bundled: the page's HTML (the script now loads from `scriptUrl`) and the script. */
  bundleRunnerPage(pagePath: string, scriptUrl: string): Promise<{ html: string; script: string }>;
}

/** The bundle failed: the message is esbuild's own, with the file, line and the source around it. */
export class BundleError extends Error {}

const INLINE_MODULE = /<script type="module">([\s\S]*?)<\/script>/;

const COMMON = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  // What Vite's dev server compiled to: modern syntax kept, the tsconfig's own semantics read from the nearest tsconfig.json.
  target: 'esnext',
  write: false,
  sourcemap: 'inline',
  logLevel: 'silent',
  // A dev server runs every import a module makes. The packages say `sideEffects: false`, and @diorama/draw registers its
  // brushes and its boolean engine by importing them, so a bundler that believed the field would leave them out.
  ignoreAnnotations: true,
  // The packages of the workspace export TypeScript, and a data file is imported as it is (`../style.lock.json`).
  loader: { '.json': 'json' },
  // A few dependencies read it to tell development from production; the browser has no `process`.
  define: { 'process.env.NODE_ENV': '"development"' },
} as const;

async function failure(error: unknown): Promise<BundleError> {
  const messages = (error as BuildFailure)?.errors;
  if (!Array.isArray(messages) || messages.length === 0) return new BundleError(String((error as Error)?.message ?? error));
  const lines = await formatMessages(messages, { kind: 'error', color: false, terminalWidth: 100 });
  return new BundleError(lines.join('\n').trim());
}

/** The specifiers a page may import from the shared engine files: every export of every workspace package that needs nothing from outside (a package with a peer dependency, the Phaser one, is a game's). */
async function vendorSpecifiers(root: string): Promise<string[]> {
  const specs: string[] = [];
  let folders: string[];
  try {
    folders = (await readdir(join(root, 'packages'), { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return specs;
  }
  for (const folder of folders) {
    let manifest: { name?: string; exports?: Record<string, unknown>; peerDependencies?: Record<string, string> };
    try {
      manifest = JSON.parse(await readFile(join(root, 'packages', folder, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!manifest.name || !manifest.exports || typeof manifest.exports !== 'object' || manifest.peerDependencies) continue;
    for (const key of Object.keys(manifest.exports)) {
      if (key === '.' || (key.startsWith('./') && !key.includes('*'))) specs.push(`${manifest.name}${key.slice(1)}`);
    }
  }
  return specs;
}

/** Makes the specifiers of the shared engine files imports of their URL instead of code inside the bundle. */
function sharedEngine(specs: Set<string>): Plugin {
  return {
    name: 'diorama-shared-engine',
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, (args) => (specs.has(args.path) ? { path: `${VENDOR_URL}${args.path}.js`, external: true } : undefined));
    },
  };
}

/** A bundler of the repository at `rootDir`. */
export function createBundler(rootDir: string): Bundler {
  const root = resolve(rootDir);
  const sources = nodeSourceReader(root);
  const bundles = new Map<string, Promise<Bundle>>();
  const vendorSpecs = new Set<string>();
  let vendor: Promise<Map<string, string>> | undefined;
  const shared = sharedEngine(vendorSpecs);

  /** One build of every shared engine file, in chunks they share (`splitting`), kept in memory by path under VENDOR_URL. */
  const buildVendor = (): Promise<Map<string, string>> => (vendor ??= (async () => {
    const specs = await vendorSpecifiers(root);
    const outdir = join(root, '.diorama-vendor');
    const resolver: Plugin = {
      name: 'diorama-vendor-entries',
      setup(b) {
        b.onResolve({ filter: /^diorama-vendor:/ }, async (args) => {
          const found = await b.resolve(args.path.slice('diorama-vendor:'.length), { kind: 'import-statement', resolveDir: root });
          return found.errors.length ? { errors: found.errors } : { path: found.path };
        });
      },
    };
    try {
      const result = await build({
        ...COMMON,
        sourcemap: false,
        splitting: true,
        outdir,
        absWorkingDir: root,
        entryPoints: specs.map((spec) => ({ in: `diorama-vendor:${spec}`, out: spec })),
        plugins: [resolver],
      });
      const files = new Map<string, string>();
      for (const file of result.outputFiles) files.set(relative(outdir, file.path).split('\\').join('/'), file.text);
      for (const spec of specs) vendorSpecs.add(spec);
      return files;
    } catch (error) {
      throw await failure(error);
    }
  })());
  const pages = new Map<string, Promise<{ html: string; script: string }>>();

  const keyOf = async (projectDir: string, sheetPath: string): Promise<string> => {
    // A reader of its own: the files are read as they are now, not as an earlier call saw them.
    const closure = await createClosureReader(sources.read, sources.list, projectDir)(sheetPath);
    return sha256(esbuildVersion, sheetPath, ...closure.files.map(([path, sha]) => `\n${path}\0${sha}`));
  };

  return {
    vendorUrl: VENDOR_URL,
    async ready() {
      await buildVendor();
    },
    async vendorFile(path) {
      return (await buildVendor()).get(path) ?? null;
    },
    async bundleSheet(projectDir, sheetPath) {
      const key = await keyOf(projectDir, sheetPath);
      let pending = bundles.get(key);
      if (!pending) {
        pending = (async () => {
          try {
            await buildVendor();
            const result = await build({ ...COMMON, entryPoints: [resolve(root, sheetPath)], absWorkingDir: root, plugins: [shared] });
            return { key, code: result.outputFiles[0].text };
          } catch (error) {
            throw await failure(error);
          }
        })();
        bundles.set(key, pending);
        // A failed build is not kept: the next ask builds again (the source may have been fixed).
        pending.catch(() => { if (bundles.get(key) === pending) bundles.delete(key); });
      }
      return pending;
    },
    bundleRunnerPage(pagePath, scriptUrl) {
      let pending = pages.get(pagePath);
      if (!pending) {
        pending = (async () => {
          const html = await readFile(resolve(root, pagePath), 'utf8');
          const inline = INLINE_MODULE.exec(html);
          if (!inline) throw new BundleError(`${pagePath} has no inline module script to bundle`);
          try {
            await buildVendor();
            const result = await build({
              ...COMMON,
              stdin: { contents: inline[1], resolveDir: root, sourcefile: pagePath, loader: 'js' },
              absWorkingDir: root,
              plugins: [shared],
            });
            return { html: html.replace(INLINE_MODULE, `<script type="module" src="${scriptUrl}"></script>`), script: result.outputFiles[0].text };
          } catch (error) {
            throw await failure(error);
          }
        })();
        pages.set(pagePath, pending);
        pending.catch(() => pages.delete(pagePath));
      }
      return pending;
    },
  };
}
