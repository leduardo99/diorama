import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import { getRequestListener } from '@hono/node-server';
import { existsSync } from 'node:fs';
import { resolve, extname, join, relative, sep } from 'node:path';
import type { createApp as CreateApp, isApiPath as IsApiPath } from './apps/server/src/app';
import type { ChangeSource } from './apps/server/src/events';
import { LAYOUT, PROJECT_ROOTS, listProjects } from './apps/cli/project';

// "@/..." resolves to the viewer sources. Added by a plugin so the shared resolve.alias block stays as it is.
function viewerPathsPlugin(): Plugin {
  return {
    name: 'viewer-paths',
    config: () => ({ resolve: { alias: { '@': resolve(__dirname, 'apps/viewer/src') } } }),
  };
}

// The viewer's files live in apps/viewer/ but its public address is /viewer/ (the router's basepath, the redirect page at the
// root): Vite names an HTML output by its path from the root, so the build moves it to viewer/index.html. Its script and style
// URLs are absolute (/assets/...), so the page does not care where it sits.
function viewerBuildPathPlugin(): Plugin {
  return {
    name: 'viewer-build-path',
    apply: 'build',
    // After Vite's own HTML plugin has emitted the page.
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['apps/viewer/index.html'];
        if (page) {
          page.fileName = 'viewer/index.html';
          delete bundle['apps/viewer/index.html'];
          bundle[page.fileName] = page;
        }
      },
    },
  };
}

function dioramaApiPlugin(): Plugin {
  return {
    name: 'diorama-api',
    async configureServer(server) {
      // The API is loaded by Vite's own module loader, not imported at the top of this file: Vite runs this file through Node,
      // which cannot resolve the `.js` specifiers inside the workspace packages (`@diorama/schema`, which the commands read
      // JSON through), so a static import here would stop `npm run view` and `npx vite` before they start.
      const { createApp, isApiPath } = (await server.ssrLoadModule('/apps/server/src/app.ts')) as { createApp: typeof CreateApp; isApiPath: typeof IsApiPath };
      // The repository root: the viewer's projects live in projects/ (apps/cli/project.ts, VIEWER_ROOTS); the samples in
      // examples/ are not listed, and npm run example copies one in.
      const repo = server.config.root;

      // The viewer is a single-page app served under /viewer/ while its files live in apps/viewer/: the address and its deep
      // links must reach apps/viewer/index.html, not the redirect page at the repository root that Vite would fall back to.
      server.middlewares.use((req, _res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (path === '/viewer/' || path === '/viewer/index.html' || (path.startsWith('/viewer/') && !extname(path) && !path.startsWith('/viewer/@') && String(req.headers.accept ?? '').includes('text/html'))) {
          req.url = '/apps/viewer/index.html';
        }
        next();
      });

      // A project's game (game/index.html) and the Phaser test bench (packages/phaser/demo/index.html) are folders' pages,
      // served for the address with its slash (`/projects/my-game/game/`). Without the slash Vite finds no file and falls back
      // to the repository's root page, which sends you to the viewer: send the address to the folder instead, with its query.
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        const at = url.indexOf('?');
        const path = at < 0 ? url : url.slice(0, at);
        const page = /^\/(?:(?:projects|examples)\/[\w-][\w.-]*\/game|packages\/phaser\/demo)$/.test(path);
        if (page && existsSync(join(repo, path, 'index.html'))) {
          res.statusCode = 302;
          res.setHeader('Location', `${path}/${at < 0 ? '' : url.slice(at)}`);
          res.end();
          return;
        }
        next();
      });

      // The API is a Hono app of its own (server/src/app.ts), mounted here so `npm run view` stays one command and one
      // process; `npm run server` runs it alone. A request reaches it when its path borders a route on "/", "." or the
      // end, the rule the connect mounts above applied: everything else falls through to Vite as before.
      // The server's events follow the files through Vite's own watcher (catalog.changed, example.changed).
      const changes: ChangeSource = (listener) => {
        const events = ['add', 'change', 'unlink', 'addDir', 'unlinkDir'] as const;
        for (const event of events) server.watcher.on(event, listener);
        return () => { for (const event of events) server.watcher.off(event, listener); };
      };
      const api = getRequestListener(createApp({ root: repo, changes }).fetch, { overrideGlobalObjects: false });
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (!isApiPath(path)) return next();
        api(req, res).catch(next);
      });

    },

    // Vite reloads every open page when a module outside any HMR boundary is changed, created or deleted. Projects (src/,
    // sheets/), the engine and the tools are such modules: the viewer reads the catalog from the server and loads the kits
    // it needs on demand, and a reload would throw away its state and its toasts (the Undo that follows a delete, the
    // progress of "Try the sample"). `hotUpdate` sees all three kinds of event; the older `handleHotUpdate` saw changes
    // only, so creating or deleting a project's files (Delete project, npm run example, a new asset) still reloaded it.
    hotUpdate({ file, server }) {
      const rel = relative(server.config.root, file).split(sep).join('/');
      // The pages are the browser's: the client environment sends their reloads, once.
      const client = this.environment.name === 'client';
      // @diorama/phaser is in no page but its test bench (packages/phaser/demo/) and the projects' games (the viewer plays
      // the exports with the runtime alone): reload those pages, and only them. Every folder of projects/ and examples/
      // counts, a sample that a project of the same name hides too (each has its own game page).
      if (rel.startsWith('packages/phaser/')) {
        if (client) {
          const games = PROJECT_ROOTS.flatMap((root) => listProjects(server.config.root, [root])).filter(({ dir }) => existsSync(join(dir, LAYOUT.game, 'index.html')));
          for (const path of ['/packages/phaser/demo/index.html', ...games.map(({ rel: project }) => `/${project}/${LAYOUT.game}/index.html`)]) {
            this.environment.hot.send({ type: 'full-reload', path });
          }
        }
        return [];
      }
      if (!/^(projects|examples|templates|apps\/cli|tests\/fixtures|packages\/(?:core|draw|volume|rig))\//.test(rel)) return;
      // A project's game (game/, rule 8 of docs/ARCHITECTURE.md) is a page of its own: reload that page, and only that one.
      const game = /^((?:projects|examples)\/[^/]+\/game)\//.exec(rel);
      if (game && client) this.environment.hot.send({ type: 'full-reload', path: `/${game[1]}/index.html` });
      return [];
    },
  };
}

export default defineConfig({
  plugins: [
    // The router plugin must run before the React plugin.
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routesDirectory: './apps/viewer/src/routes',
      generatedRouteTree: './apps/viewer/src/routeTree.gen.ts',
    }),
    react(),
    tailwindcss(),
    viewerPathsPlugin(),
    viewerBuildPathPlugin(),
    dioramaApiPlugin(),
  ],
  // @diorama/* are the workspace packages (packages/*): node_modules/@diorama/<name> links to each, and their exports name the
  // TypeScript sources, so Vite needs no alias for them.
  // Pre-bundled when the server starts: a game page (npm run game) and the Phaser test bench import Phaser, and finding it
  // only then would make Vite reload every open page, the viewer's too.
  optimizeDeps: { include: ['phaser'] },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        viewer: resolve(__dirname, 'apps/viewer/index.html'),
      },
    },
  },
  // Fixed port: if 5173 is taken, fail with a clear error instead of silently serving elsewhere.
  server: {
    port: 5173,
    strictPort: true,
    open: false,
    // Local only: the viewer is not reachable from other machines on the network.
    host: 'localhost',
    // npm run example builds its copy in a hidden folder of projects/ and renames it into place: a watch inside it
    // would hold the folder open, and Windows refuses to rename a folder while anything inside it is open.
    watch: { ignored: ['**/projects/.*/**'] },
  },
});
