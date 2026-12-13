import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, posix, resolve, sep } from 'node:path';

console.log('🧪 Checking the public surface and the dependency direction (docs/ARCHITECTURE.md)...\n');

const ROOT = resolve('.').split(sep).join('/');
const problems: string[] = [];

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'temp', 'scratch', '.tanstack', '.diorama-trash', '.docs-snippets']);

function scanFiles(dir: string, exts = ['.ts', '.tsx']): string[] {
  const results: string[] = [];
  try {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        if (SKIP_DIRS.has(entry)) continue;
        results.push(...scanFiles(full, exts));
      } else if (exts.some(ext => full.endsWith(ext)) && !full.endsWith('.d.ts')) {
        results.push(full);
      }
    }
  } catch {
    // The directory may not exist (a fresh clone has no projects).
  }
  return results;
}

/** The text of a TypeScript file with comments removed (strings are kept as they are). */
function stripComments(source: string): string {
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      out += source.slice(i, end < 0 ? source.length : end + 2).replace(/[^\n]/g, '');
      i = end < 0 ? source.length : end + 1;
    } else if (ch === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      i = (end < 0 ? source.length : end) - 1;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) j += source[j] === '\\' ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j;
    } else {
      out += ch;
    }
  }
  return out;
}

/** Every module specifier a file imports, re-exports or loads dynamically. */
function specifiersOf(file: string): string[] {
  const code = stripComments(readFileSync(file, 'utf8'));
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/gm;
  return [...code.matchAll(re)].map(match => match[2]);
}

/** The repository-relative path of a file, with forward slashes. */
const rel = (file: string) => {
  const path = file.split(sep).join('/');
  return path.startsWith(`${ROOT}/`) ? path.slice(ROOT.length + 1) : path;
};

/** The workspace packages (packages/<folder>/package.json), by folder. */
interface Workspace {
  folder: string;
  name: string;
  exports: Record<string, string>;
  dependencies: string[];
}
const WORKSPACES: Workspace[] = readdirSync('packages')
  .filter(folder => existsSync(join('packages', folder, 'package.json')))
  .sort()
  .map(folder => {
    const json = JSON.parse(readFileSync(join('packages', folder, 'package.json'), 'utf8')) as { name: string; exports: Record<string, string>; dependencies?: Record<string, string> };
    return { folder, name: json.name, exports: json.exports, dependencies: Object.keys(json.dependencies ?? {}) };
  });

/** Every entrypoint a package exports, by the specifier it is imported with, to the repository path (no extension) it lands on. */
const ENTRYPOINTS: Record<string, string> = {};
for (const workspace of WORKSPACES) {
  for (const [subpath, file] of Object.entries(workspace.exports)) {
    ENTRYPOINTS[subpath === '.' ? workspace.name : `${workspace.name}${subpath.slice(1)}`] = posix.join('packages', workspace.folder, file).replace(/\.ts$/, '');
  }
}

/** The repository path (no extension) a specifier lands on, or undefined for a package that is not ours. */
function target(file: string, spec: string): string | undefined {
  if (spec in ENTRYPOINTS) return ENTRYPOINTS[spec];
  if (spec.startsWith('@/')) return `apps/viewer/src/${spec.slice(2)}`;
  if (!spec.startsWith('.')) return undefined;
  return posix.normalize(posix.join(posix.dirname(rel(file)), spec)).replace(/\.(js|ts|tsx)$/, '');
}

const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

const report = (message: string) => problems.push(message);

// ---------------------------------------------------------------------------------------------
// The engine is five packages. Which may import which (ARCH-01, D-44):
//   core <- draw <- volume <- rig, and core <- pixel <- rig
// core imports nothing of the others; draw takes only the basics of core (random, noise, color); pixel imports core alone
// (random, noise, color, direction and checks), never draw or volume, so a pixel sheet needs no browser; rig may use pixel.
// ---------------------------------------------------------------------------------------------

type Layer = 'core' | 'draw' | 'volume' | 'rig' | 'pixel';
const LAYERS: Layer[] = ['core', 'draw', 'volume', 'rig', 'pixel'];

/** Which layers each layer may import. */
const MAY_IMPORT: Record<Layer, Layer[]> = {
  core: ['core'],
  draw: ['draw', 'core'],
  volume: ['volume', 'draw', 'core'],
  rig: ['rig', 'volume', 'draw', 'pixel', 'core'],
  pixel: ['pixel', 'core'],
};
const allowed = (from: Layer, to: Layer) => MAY_IMPORT[from].includes(to);

// The self-test table runs first: each verdict of the rules below, asserted before any file is scanned.
const VERDICTS: Array<[Layer, Layer, boolean]> = [
  ['volume', 'draw', true],
  ['volume', 'core', true],
  ['rig', 'volume', true],
  ['rig', 'draw', true],
  ['rig', 'core', true],
  ['draw', 'core', true],
  ['draw', 'volume', false],
  ['draw', 'rig', false],
  ['core', 'draw', false],
  ['core', 'volume', false],
  ['core', 'rig', false],
  ['volume', 'rig', false],
  ['rig', 'pixel', true],
  ['pixel', 'core', true],
  ['pixel', 'draw', false],
  ['pixel', 'volume', false],
  ['pixel', 'rig', false],
  ['draw', 'pixel', false],
  ['volume', 'pixel', false],
  ['core', 'pixel', false],
];
for (const [from, to, verdict] of VERDICTS) assert.equal(allowed(from, to), verdict, `${from} -> ${to} must be ${verdict ? 'allowed' : 'refused'}`);
assert.ok(allowed('volume', 'draw'), 'volume imports draw');
assert.ok(!allowed('draw', 'volume'), 'draw never imports volume');
assert.ok(!allowed('core', 'draw'), 'core never imports draw');
assert.ok(!allowed('pixel', 'draw') && !allowed('pixel', 'volume'), 'pixel imports neither draw nor volume: it needs no browser');
assert.ok(allowed('rig', 'pixel'), 'rig may import pixel');

/** What `draw` may take from `@diorama/core`: the basics (random, noise, color), never the barrel, which builds assets. */
const DRAW_MAY_USE_CORE = new Set(['@diorama/core/random', '@diorama/core/noise', '@diorama/core/color']);

/** What `pixel` may take from `@diorama/core`: random, color, noise (the one integer Bayer matrix, for the dither) and the two type-only modules, never the barrel, which builds assets for the browser. */
const PIXEL_MAY_USE_CORE = new Set(['@diorama/core/random', '@diorama/core/noise', '@diorama/core/color', '@diorama/core/direction', '@diorama/core/checks']);

/** The layer a repository path is in, if it is in an engine package. */
const layerOf = (path: string): Layer | undefined => LAYERS.find(layer => inside(path, `packages/${layer}`));

/** The engine package a specifier names (`@diorama/draw`, `@diorama/core/random`), if it names one. */
const layerOfSpec = (spec: string): Layer | undefined => {
  const [scope, name] = spec.split('/');
  return scope === '@diorama' ? LAYERS.find(layer => layer === name) : undefined;
};

// ---------------------------------------------------------------------------------------------
// 1. The public surface: everything outside the engine reaches it through the entrypoints a package
//    exports, never through internal/ and never through a path into packages/.
// ---------------------------------------------------------------------------------------------

const outsideEngine = [
  ...scanFiles('projects'),
  ...scanFiles('examples'),
  ...scanFiles('templates'),
  ...scanFiles('tests/fixtures'),
  ...scanFiles('apps/cli'),
  ...scanFiles('apps/viewer'),
];

for (const file of outsideEngine) {
  for (const spec of specifiersOf(file)) {
    if (/(^|\/)internal(\/|$)/.test(spec)) {
      report(`${rel(file)} imports "${spec}": internal/ is private implementation.`);
    }
    if (spec.startsWith('@diorama/') && !(spec in ENTRYPOINTS)) {
      report(`${rel(file)} imports "${spec}", which no package exports: only ${Object.keys(ENTRYPOINTS).join(', ')} are public.`);
    }
  }
}

// The public entrypoints do not export internal paths.
for (const layer of LAYERS) {
  const entry = `packages/${layer}/src/index.ts`;
  for (const line of readFileSync(entry, 'utf8').split('\n')) {
    if (line.trim().startsWith('export') && line.includes('/internal/')) {
      report(`${entry} leaks internal implementation: ${line.trim()}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 2. The dependency direction inside the engine, package by package.
// ---------------------------------------------------------------------------------------------

/** Which sibling packages each engine package imports, to compare with what its package.json lists. */
const imported: Record<Layer, Set<string>> = { core: new Set(), draw: new Set(), volume: new Set(), rig: new Set(), pixel: new Set() };

for (const from of LAYERS) {
  for (const file of scanFiles(`packages/${from}`)) {
    for (const spec of specifiersOf(file)) {
      if (spec.startsWith('.')) {
        const landed = target(file, spec);
        if (!landed || !inside(landed, `packages/${from}`)) {
          report(`${rel(file)} imports "${spec}"${landed ? ` (${landed})` : ''}: a package reaches another through its name (@diorama/<name>), never by a relative path, and nothing outside packages/${from}.`);
        }
        continue;
      }
      const to = layerOfSpec(spec);
      if (!to) {
        if (spec.startsWith('@diorama/')) report(`${rel(file)} imports "${spec}": the engine never imports the packages that play its files (core <- draw <- volume <- rig and core <- pixel <- rig only).`);
        else if (/^(apps|scripts|projects|examples|tests)\//.test(spec)) report(`${rel(file)} imports "${spec}": the engine never imports apps, scripts, projects, examples or tests.`);
        continue;
      }
      if (to === from) continue;
      imported[from].add(`@diorama/${to}`);
      if (!allowed(from, to)) report(`${rel(file)} imports "${spec}": ${from} imports nothing of ${to} (core <- draw <- volume <- rig, core <- pixel <- rig).`);
      else if (from === 'draw' && to === 'core' && !DRAW_MAY_USE_CORE.has(spec)) report(`${rel(file)} imports "${spec}": draw takes only the basics of @diorama/core (${[...DRAW_MAY_USE_CORE].join(', ')}), never its barrel.`);
      else if (from === 'pixel' && to === 'core' && !PIXEL_MAY_USE_CORE.has(spec)) report(`${rel(file)} imports "${spec}": pixel takes only ${[...PIXEL_MAY_USE_CORE].join(', ')} from @diorama/core, never its barrel.`);
      else if (!(spec in ENTRYPOINTS)) report(`${rel(file)} imports "${spec}", which @diorama/${to} does not export.`);
    }
  }
  // A package lists the siblings it imports, and no others.
  const listed = WORKSPACES.find(workspace => workspace.folder === from)!.dependencies.filter(name => name.startsWith('@diorama/')).sort();
  const used = [...imported[from]].sort();
  if (listed.join() !== used.join()) report(`packages/${from}/package.json lists ${listed.join(', ') || 'no @diorama/* package'} but its files import ${used.join(', ') || 'none'}: it lists the packages it imports and no others.`);
}

// ---------------------------------------------------------------------------------------------
// 3. The packages games and the viewer share: @diorama/runtime imports nothing (not an engine
//    package, not another package, not Node; the DOM is left out by its own tsconfig, which
//    tests/runtime/standalone.test.ts compiles it with); @diorama/phaser imports only the runtime
//    and phaser (tests/phaser/standalone.test.ts compiles it alone), and its `sheets` entry not
//    even phaser, so it runs without a browser; the engine never imports them (the producer and
//    the players share the files, not code); and everything else reaches a package through its
//    name, never by a path into packages/.
// ---------------------------------------------------------------------------------------------

const RUNTIME = 'packages/runtime';
const runtimeFiles = scanFiles(RUNTIME);
for (const file of runtimeFiles) {
  for (const spec of specifiersOf(file)) {
    const landed = target(file, spec);
    if (!spec.startsWith('.') || !landed || !inside(landed, RUNTIME)) {
      report(`${rel(file)} imports "${spec}"${landed ? ` (${landed})` : ''}: @diorama/runtime imports nothing outside packages/runtime (no engine package, no other package, no node: modules).`);
    }
  }
}
const PHASER = 'packages/phaser';
const PHASER_IMPORTS = ['phaser', '@diorama/runtime'];
const phaserFiles = scanFiles(PHASER);
for (const file of phaserFiles) {
  for (const spec of specifiersOf(file)) {
    const landed = target(file, spec);
    const own = spec.startsWith('.') && landed !== undefined && inside(landed, PHASER);
    if (!own && !PHASER_IMPORTS.includes(spec)) {
      report(`${rel(file)} imports "${spec}"${landed ? ` (${landed})` : ''}: @diorama/phaser imports only its own files, ${PHASER_IMPORTS.join(' and ')} (no engine package, no other package, no node: modules).`);
    }
  }
}
// @diorama/schema reads and checks JSON for every package and app, so it imports zod and its own files and nothing else
// (no engine package, no other package, no node: modules).
const SCHEMA = 'packages/schema';
const schemaFiles = scanFiles(SCHEMA);
for (const file of schemaFiles) {
  for (const spec of specifiersOf(file)) {
    const landed = target(file, spec);
    const own = spec.startsWith('.') && landed !== undefined && inside(landed, SCHEMA);
    if (!own && spec !== 'zod') {
      report(`${rel(file)} imports "${spec}"${landed ? ` (${landed})` : ''}: @diorama/schema imports only its own files and zod (no engine package, no other package, no node: modules).`);
    }
  }
}
const SHEETS_ENTRY = `${PHASER}/src/sheets.ts`;
for (const spec of specifiersOf(resolve(SHEETS_ENTRY))) {
  if (spec !== '@diorama/runtime') report(`${SHEETS_ENTRY} imports "${spec}": @diorama/phaser/sheets runs without Phaser (in node, in the tests), so it imports only @diorama/runtime.`);
}

/**
 * Outside packages/, a package is reached through its name (`@diorama/runtime`), never by a path into packages/: the
 * workspace links resolve the name in tsx, tsc and Vite alike, so the tools and the tests use it as the viewer does.
 */
function pathIntoPackage(file: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const landed = target(file, spec);
  if (!landed || !inside(landed, 'packages') || inside(rel(file), 'packages')) return null;
  return `${rel(file)} imports "${spec}" (${landed}): reach a package through its name (${Object.keys(ENTRYPOINTS).join(', ')}), not by a path into packages/.`;
}
for (const file of [...outsideEngine, ...scanFiles('tests'), ...scanFiles('scripts')]) {
  for (const spec of specifiersOf(file)) {
    const problem = pathIntoPackage(file, spec);
    if (problem) report(problem);
  }
}

// ---------------------------------------------------------------------------------------------
// 4. The server: it imports its own files and apps/cli/ alone, and nothing imports it but
//    vite.config.ts, its own tests and the viewer — which imports apps/server/src/contract.ts alone,
//    and with `import type` only, so none of the server ships in the viewer's bundle
//    (docs/ARCHITECTURE.md).
// ---------------------------------------------------------------------------------------------

const CONTRACT = 'apps/server/src/contract';

/** True only when every occurrence of `spec` in `file` is an `import type` or `export type` statement. */
function typeOnlyImport(file: string, spec: string): boolean {
  const code = stripComments(readFileSync(file, 'utf8'));
  const esc = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const typed = code.match(new RegExp(`\\b(?:import|export)\\s+type\\b[^;'"]*\\bfrom\\s*['"]${esc}['"]`, 'gm')) ?? [];
  const any = code.match(new RegExp(`(['"])${esc}\\1`, 'g')) ?? [];
  return typed.length === any.length;
}

const serverFiles = scanFiles('apps/server');
for (const file of serverFiles) {
  for (const spec of specifiersOf(file)) {
    const landed = target(file, spec);
    // The strict schemas (@diorama/schema) are how the server reads its JSON; no other package of this repository is its to import.
    if (landed && !inside(landed, 'apps/server') && !inside(landed, 'apps/cli') && !inside(landed, 'packages/schema/src')) {
      report(`${rel(file)} imports "${spec}" (${landed}): apps/server/ imports its own files, apps/cli/ and @diorama/schema alone (packages like hono aside).`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 4b. The server's one door to the disk (ARCH-06, docs/ARCHITECTURE.md "The server"): inside apps/server/src only
//     workspace.ts imports node:fs or node:fs/promises, and no server file reaches the disk through apps/cli either: it may
//     not import trash.ts (renames and deletes), nor the functions of project.ts that list or walk folders. Two residuals
//     are named, not hidden: lock.ts (the example lock, a fixed path), sources.ts (reads the user's sheet code to find its
//     engine and newest import) and api-token.ts (the token file, a fixed path, written before any request exists).
// ---------------------------------------------------------------------------------------------

const DOOR = 'apps/server/src/workspace.ts';
const DISK_MODULES = new Set(['fs', 'fs/promises', 'node:fs', 'node:fs/promises']);
/** What a server file may take from apps/cli/project.ts: constants and a pure predicate, none of the functions that read folders. */
const PURE_FROM_PROJECT = new Set(['LAYOUT', 'VIEWER_ROOTS', 'isSheetFile', 'ProjectRoot', 'ProjectRef']);
/** apps/cli modules a server file may not import at all: they move and delete files, or read the disk on their own (node-store.ts is the render cache's disk, which the server reaches through its workspace). */
const NEVER_FROM_SERVER = new Set(['apps/cli/trash', 'apps/cli/render/node-store']);

/** The names a statement imports from a module (`*` for a namespace, default or dynamic import). */
function namesImported(file: string, spec: string): string[] {
  const code = stripComments(readFileSync(file, 'utf8'));
  const esc = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names: string[] = [];
  for (const match of code.matchAll(new RegExp(`\\b(?:import|export)\\s+(type\\s+)?(\\{[^}]*\\}|[^;'"{]*)\\s*from\\s*['"]${esc}['"]`, 'gm'))) {
    const list = match[2].trim();
    if (!list.startsWith('{')) names.push('*');
    else for (const item of list.slice(1, -1).split(',')) if (item.trim()) names.push(item.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]);
  }
  if (names.length === 0) names.push('*');
  return names;
}

/** What is wrong with a server file importing `spec` (landing on `landed` when it is one of ours), or null. `names` is what it takes from it. */
function diskProblem(file: string, spec: string, landed: string | undefined, names: string[]): string | null {
  if (DISK_MODULES.has(spec) && file !== DOOR) return `${file} imports "${spec}": inside apps/server/src only workspace.ts touches the disk; use the workspace.`;
  if (landed && NEVER_FROM_SERVER.has(landed)) return `${file} imports "${spec}": ${landed} moves and deletes files itself; the server does that through the workspace.`;
  if (landed === 'apps/cli/project') {
    const impure = names.filter(name => !PURE_FROM_PROJECT.has(name));
    if (impure.length) return `${file} takes ${impure.join(', ')} from "${spec}": project.ts reads folders itself; list and walk through the workspace (only ${[...PURE_FROM_PROJECT].join(', ')} are free of the disk).`;
  }
  return null;
}

// The verdicts, asserted before any file is scanned (the rule can only fail if these hold).
for (const [file, spec, landed, names, bad] of [
  [DOOR, 'node:fs/promises', undefined, ['*'], false],
  [DOOR, 'node:fs', undefined, ['*'], false],
  ['apps/server/src/catalog.ts', 'node:fs', undefined, ['*'], true],
  ['apps/server/src/catalog.ts', 'node:fs/promises', undefined, ['*'], true],
  ['apps/server/src/app.ts', 'fs', undefined, ['*'], true],
  ['apps/server/src/main.ts', 'fs/promises', undefined, ['*'], true],
  ['apps/server/src/app.ts', 'node:path', undefined, ['*'], false],
  ['apps/server/src/assets-fs.ts', '../../cli/trash', 'apps/cli/trash', ['deleteProject'], true],
  ['apps/server/src/catalog.ts', '../../cli/project', 'apps/cli/project', ['listProjects'], true],
  ['apps/server/src/catalog.ts', '../../cli/project', 'apps/cli/project', ['walkFiles', 'LAYOUT'], true],
  ['apps/server/src/catalog.ts', '../../cli/project', 'apps/cli/project', ['*'], true],
  ['apps/server/src/catalog.ts', '../../cli/project', 'apps/cli/project', ['LAYOUT', 'isSheetFile'], false],
  ['apps/server/src/assets-fs.ts', '../../cli/project', 'apps/cli/project', ['LAYOUT', 'ProjectRoot'], false],
  ['apps/server/src/app.ts', '../../cli/lock', 'apps/cli/lock', ['lockHolder'], false],
  ['apps/server/src/app.ts', '../../cli/render/node-store', 'apps/cli/render/node-store', ['nodeCacheStore'], true],
  ['apps/server/src/app.ts', '../../cli/render/cache', 'apps/cli/render/cache', ['createRenderCache'], false],
] as Array<[string, string, string | undefined, string[], boolean]>) {
  assert.equal(diskProblem(file, spec, landed, names) !== null, bad, `${file} importing ${names.join(',')} from ${spec} must be ${bad ? 'refused' : 'allowed'}`);
}

for (const file of serverFiles) {
  for (const spec of specifiersOf(file)) {
    const landed = target(file, spec);
    const problem = diskProblem(rel(file), spec, landed, landed === 'apps/cli/project' || (landed && NEVER_FROM_SERVER.has(landed)) ? namesImported(file, spec) : ['*']);
    if (problem) report(problem);
  }
}

const outsideServer = [
  ...scanFiles('packages'),
  ...scanFiles('apps/cli'),
  ...scanFiles('scripts'),
  ...scanFiles('apps/viewer'),
  ...scanFiles('templates'),
  ...scanFiles('examples'),
  ...scanFiles('projects'),
  ...scanFiles('tests'),
  resolve('vite.config.ts'),
];
for (const file of outsideServer) {
  for (const spec of specifiersOf(file)) {
    const landed = target(file, spec);
    if (!landed || !inside(landed, 'apps/server')) continue;
    const allowedImport =
      rel(file) === 'vite.config.ts' ||
      inside(rel(file), 'tests') ||
      (inside(rel(file), 'apps/viewer') && landed === CONTRACT && typeOnlyImport(file, spec));
    if (!allowedImport) {
      report(`${rel(file)} imports "${spec}" (${landed}): nothing imports apps/server/ but vite.config.ts, tests/ and the viewer (apps/server/src/contract.ts, with import type alone).`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 4c. The render cache never touches the disk itself (REND-02, D-32): its key, closure, engine hash and store logic take
//     their reads, listings and writes as injected functions, so the local server can run them through its workspace
//     (plan 02-21). None of them, and nothing they import inside the repository, imports a file-system module; the node
//     implementation is apps/cli/render/node-store.ts, which the server never imports (4b).
// ---------------------------------------------------------------------------------------------

const DISK_FREE = ['apps/cli/render/key', 'apps/cli/render/closure', 'apps/cli/render/engine-hash', 'apps/cli/render/cache'];

/** The file-system module that `entry` (a path without extension) reaches through the modules of the repository it imports, or null. `modules` is one module's imports by path. */
function reachedDisk(entry: string, modules: (path: string) => string[] | undefined): string | null {
  const seen = new Set<string>();
  const pending = [entry];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (seen.has(at)) continue;
    seen.add(at);
    for (const spec of modules(at) ?? []) {
      if (DISK_MODULES.has(spec)) return `${entry} reaches "${spec}" through ${at}`;
      const landed = spec.startsWith('.') ? posix.normalize(posix.join(posix.dirname(at), spec)).replace(/\.(js|ts)$/, '') : undefined;
      if (landed) pending.push(landed);
    }
  }
  return null;
}

// The verdicts, asserted before any file is scanned.
{
  const graph: Record<string, string[]> = {
    'apps/cli/render/a': ['./b', 'node:path'],
    'apps/cli/render/b': ['../c.js'],
    'apps/cli/c': ['node:fs/promises'],
    'apps/cli/render/clean': ['./b2', 'zod'],
    'apps/cli/render/b2': ['node:crypto'],
  };
  assert.ok(reachedDisk('apps/cli/render/a', (path) => graph[path]), 'a module that imports one that imports node:fs reaches the disk');
  assert.equal(reachedDisk('apps/cli/render/clean', (path) => graph[path]), null, 'node:path and node:crypto are not the disk');
}

for (const entry of DISK_FREE) {
  const problem = reachedDisk(entry, (path) => (existsSync(`${path}.ts`) ? specifiersOf(`${path}.ts`) : undefined));
  if (problem) report(`${problem}: the render cache modules take their disk access as injected functions (apps/cli/render/node-store.ts holds the node implementation).`);
}

// ---------------------------------------------------------------------------------------------
// 5. Nothing imports tests/.
// ---------------------------------------------------------------------------------------------

const everythingButTests = [
  ...scanFiles('packages'),
  ...scanFiles('apps/cli'),
  ...scanFiles('scripts'),
  ...scanFiles('apps/server'),
  ...scanFiles('apps/viewer'),
  ...scanFiles('templates'),
  ...scanFiles('examples'),
  ...scanFiles('projects'),
  resolve('vite.config.ts'),
];
for (const file of everythingButTests) {
  for (const spec of specifiersOf(file)) {
    const landed = target(file, spec);
    if ((landed && inside(landed, 'tests')) || /(^|\/)tests\//.test(spec)) report(`${rel(file)} imports "${spec}": nothing imports tests/.`);
  }
}

// ---------------------------------------------------------------------------------------------
// 6. Dependency confusion (T-01-17): every @diorama/* in node_modules is a symlink into this repository and every
//    lockfile entry for one is a workspace link, so `npm ci` can never fetch one from a registry.
// ---------------------------------------------------------------------------------------------

const LINKED = ['packages', 'apps'];
const linkDir = resolve('node_modules', '@diorama');
if (!existsSync(linkDir)) report('node_modules/@diorama is missing: run npm ci, which links the workspace packages.');
else {
  for (const name of readdirSync(linkDir)) {
    const link = join(linkDir, name);
    if (!lstatSync(link).isSymbolicLink()) {
      report(`node_modules/@diorama/${name} is not a symlink: a workspace package is linked, never installed from a registry.`);
      continue;
    }
    const real = realpathSync(link).split(sep).join('/');
    if (!LINKED.some(folder => real.startsWith(`${realpathSync(ROOT).split(sep).join('/')}/${folder}/`))) {
      report(`node_modules/@diorama/${name} links to ${real}, outside ${LINKED.join('/ and ')}/ of this repository.`);
    }
  }
  for (const workspace of WORKSPACES) {
    if (!existsSync(join(linkDir, workspace.name.slice('@diorama/'.length)))) report(`node_modules/${workspace.name} is missing: run npm ci.`);
  }
}
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { link?: boolean; resolved?: string }> };
for (const [key, entry] of Object.entries(lock.packages)) {
  if (!key.startsWith('node_modules/@diorama/') && !/(^|\/)node_modules\/@diorama\//.test(key)) continue;
  if (entry.link !== true || !LINKED.some(folder => entry.resolved?.startsWith(`${folder}/`))) {
    report(`package-lock.json: "${key}" is not a workspace link into ${LINKED.join('/ or ')}/ (link: ${String(entry.link)}, resolved: ${entry.resolved ?? 'none'}): npm ci would fetch it from a registry.`);
  }
}
for (const workspace of WORKSPACES) {
  if (!lock.packages[`node_modules/${workspace.name}`]) report(`package-lock.json has no workspace link for ${workspace.name}.`);
}

// ---------------------------------------------------------------------------------------------
// 7. The checker itself: the rules above can only fail if these hold (the table of verdicts ran before them).
// ---------------------------------------------------------------------------------------------

assert.deepEqual(
  [...new Set([...DRAW_MAY_USE_CORE, ...PIXEL_MAY_USE_CORE])].sort(),
  Object.keys(ENTRYPOINTS).filter(spec => spec.startsWith('@diorama/core/')).sort(),
  'draw and pixel between them may take every subpath of @diorama/core and not the barrel',
);
assert.equal(target(resolve('packages/draw/src/shapes/shape.ts'), '../../../volume/src/camera.js'), 'packages/volume/src/camera', 'a relative import resolves to its repository path');
assert.equal(target(resolve('apps/viewer/src/a.ts'), '@diorama/rig'), 'packages/rig/src/index', 'a package name resolves to its entry file');
assert.equal(target(resolve('apps/viewer/src/a.ts'), '@diorama/core/random'), 'packages/core/src/random', 'and a subpath to its file');
assert.equal(target(resolve('apps/viewer/src/a.ts'), '@diorama/core/internal'), undefined, 'an unexported subpath resolves to nothing');
assert.equal(layerOf('packages/volume/src/camera'), 'volume');
assert.equal(layerOf('packages/core/src/random'), 'core');
assert.equal(layerOf('packages/runtime/src/actor'), undefined);
assert.equal(layerOf('apps/cli/cli'), undefined);
assert.equal(layerOfSpec('@diorama/core/random'), 'core');
assert.equal(layerOfSpec('@diorama/runtime'), undefined);
assert.equal(layerOfSpec('draw'), undefined);
assert.ok(specifiersOf(resolve('packages/core/src/index.ts')).includes('./asset.js'), 'the scanner reads the specifiers of a file');
assert.ok(LAYERS.every(layer => scanFiles(`packages/${layer}`).length >= 1) && scanFiles('apps/viewer').length > 20, 'the scanner finds the engine and the viewer');
assert.ok(scanFiles('packages/draw').length > 15 && scanFiles('packages/rig').length > 10, 'the engine packages hold their files');
assert.ok(runtimeFiles.length > 10 && runtimeFiles.some(f => rel(f) === `${RUNTIME}/src/index.ts`), 'the scanner finds the runtime');
assert.equal(target(resolve('apps/viewer/src/a.ts'), '@diorama/runtime'), 'packages/runtime/src/index', 'a package resolves to its entry file');
assert.equal(target(resolve('examples/x/game/main.ts'), '@diorama/phaser/sheets'), 'packages/phaser/src/sheets', 'a package entry by its subpath too');
assert.ok(schemaFiles.length >= 3 && schemaFiles.some(f => rel(f) === `${SCHEMA}/src/index.ts`), 'the scanner finds @diorama/schema');
assert.ok(phaserFiles.length > 5 && phaserFiles.some(f => rel(f) === `${PHASER}/src/index.ts`), 'the scanner finds @diorama/phaser');
assert.ok(specifiersOf(resolve(`${PHASER}/src/plugin.ts`)).includes('phaser'), 'and reads its imports of phaser');
assert.deepEqual(specifiersOf(resolve(SHEETS_ENTRY)), ['@diorama/runtime'], 'the scanner reads the sheets entry');
assert.equal(target(resolve(`${RUNTIME}/src/actor.ts`), './frames.js'), `${RUNTIME}/src/frames`);
assert.ok(specifiersOf(resolve(`${RUNTIME}/src/index.ts`)).every(spec => spec.startsWith('./')), 'the runtime\'s entry re-exports its own modules');
assert.ok(pathIntoPackage(resolve('apps/viewer/src/probe-path.ts'), '../../../packages/runtime/src/actor.js'), 'a path into packages/ from the viewer is refused');
assert.ok(pathIntoPackage(resolve('tests/runtime/probe.test.ts'), '../../packages/runtime/src/index.js'), 'from a test too, even to the entry file');
assert.ok(pathIntoPackage(resolve('apps/cli/probe.ts'), '../../packages/runtime/src/actor.js'), 'a tool may not reach inside a package');
assert.ok(pathIntoPackage(resolve('apps/cli/probe.ts'), '../../packages/volume/src/space.js'), 'nor read an engine file by its path');
assert.equal(pathIntoPackage(resolve('apps/viewer/src/probe-path.ts'), '@diorama/runtime'), null, 'the name is the way in');
assert.equal(pathIntoPackage(resolve(`${RUNTIME}/src/actor.ts`), './frames.js'), null, 'a package\'s own files are its own business');
assert.deepEqual(specifiersOf(resolve('tests/engine/boundary.test.ts')).filter(spec => spec.startsWith('.')), [], 'comments and strings do not count as imports');
assert.ok(serverFiles.length >= 4 && serverFiles.some(f => rel(f) === 'apps/server/src/app.ts'), 'the scanner finds the server');
assert.equal(typeOnlyImport(resolve('apps/viewer/src/lib/types.ts'), '../../../server/src/contract'), true, 'the viewer reads the contract by type alone');
assert.equal(typeOnlyImport(resolve('tests/server/jobs.test.ts'), '../../apps/server/src/app'), false, 'a value import is no type-only import');
assert.equal(typeOnlyImport(resolve('vite.config.ts'), './apps/server/src/app'), true, 'the dev server loads the app through Vite, so its config only names the types');

assert.equal(problems.length, 0, `Boundary problems:\n${problems.map(p => `  - ${p}`).join('\n')}`);

console.log('✔ Public surface, dependency direction, workspace links and test isolation verified!\n');
