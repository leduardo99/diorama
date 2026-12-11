/**
 * Diorama - what a sheet reaches. A sheet is a thin file: the drawing is in `src/`, often several imports deep
 * (sheet -> character -> clips -> shared skins -> theme). Both the engine of an export and its freshness follow
 * that whole chain. Shared by the viewer's catalog (`apps/server/src/catalog.ts`) and `npm run export -- --changed`;
 * the rule for "out of date" is in `apps/cli/freshness.ts`.
 *
 * Only relative imports are followed, so the engine (`@diorama/core/...`) and npm packages do not count: after a change to
 * the engine packages, export everything.
 */

import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, posix } from 'node:path';

/** Which engine draws a sheet: `@diorama/volume` (props, scenery, effects) or `@diorama/rig` (characters, gear, items). */
export type Engine = 'volume' | 'rig';

interface ParsedFile {
  mtime: number;
  engines: Engine[];
  /** Relative import specifiers, as written. */
  specs: string[];
}

const IMPORT_RE = /(?:from|import)\s*['"]([^'"]+)['"]/g;

/**
 * The specifiers a source file imports, as written (`./x`, `@diorama/volume`), found by pattern, not by parsing. The one
 * scanner of the stale badge and of the render cache's key (apps/cli/render/closure.ts), so both see the same imports.
 */
export function importsOf(code: string): string[] {
  return [...code.matchAll(IMPORT_RE)].map((match) => match[1]);
}

/** The files a relative import whose path is `base` may be, in the order they are tried. */
export function importCandidates(base: string): string[] {
  const path = base.replace(/\\/g, '/');
  // A JSON file is imported with its extension (`./style.lock.json`): the path itself is the file.
  if (/\.json$/.test(path)) return [path];
  const candidates = [`${path}.ts`, `${path}.js`, posix.join(path, 'index.ts'), posix.join(path, 'index.js')];
  // `./x.js` in a TypeScript source means `./x.ts`.
  if (/\.m?js$/.test(path)) candidates.unshift(path.replace(/\.m?js$/, '.ts'));
  return candidates;
}

/**
 * The file a relative import points at (`from` is the importing file, `spec` the specifier as written), or null when it
 * is not a local code or JSON file. `exists` says whether a path is a file, so the same rule serves the disk and a
 * listing taken through the server's workspace.
 */
export function resolveImport(from: string, spec: string, exists: (path: string) => boolean): string | null {
  const base = posix.join(dirname(from.replace(/\\/g, '/')), spec);
  return importCandidates(base).find(exists) ?? null;
}

/** What a file imports, kept until the file changes (keyed by its modification time). */
const parsedFiles = new Map<string, ParsedFile>();

async function parseFile(file: string): Promise<ParsedFile | null> {
  let mtime: number;
  try {
    mtime = (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
  const cached = parsedFiles.get(file);
  if (cached?.mtime === mtime) return cached;
  let code: string;
  try {
    code = await readFile(file, 'utf8');
  } catch {
    return null;
  }
  const engines = new Set<Engine>();
  const specs: string[] = [];
  // A JSON file counts for freshness (the style lock is one) but imports nothing.
  for (const spec of file.endsWith('.json') ? [] : importsOf(code)) {
    if (spec.startsWith('@diorama/rig')) engines.add('rig');
    else if (spec.startsWith('@diorama/volume')) engines.add('volume');
    else if (spec.startsWith('.')) specs.push(spec);
  }
  const parsed: ParsedFile = { mtime, engines: [...engines], specs };
  parsedFiles.set(file, parsed);
  return parsed;
}

export interface SourceScan {
  engines: Set<Engine>;
  /** The newest mtime among the file and the local files it imports: any of them changes what gets exported. */
  newest: number;
}

/**
 * A reader of source files for one pass over many sheets (a catalog build, an export): every file is looked at
 * once, however many sheets reach it, and the chain of imports is followed to its end (a file is visited once per
 * sheet, so cycles are harmless).
 */
export function createSourceReader(): (entry: string) => Promise<SourceScan> {
  const nodes = new Map<string, Promise<{ parsed: ParsedFile; imports: string[] } | null>>();
  const load = (file: string) => {
    let node = nodes.get(file);
    if (!node) {
      node = parseFile(file).then((parsed) => {
        if (!parsed) return null;
        const imports = parsed.specs.flatMap((spec) => resolveImport(file, spec, existsSync) ?? []);
        return { parsed, imports };
      });
      nodes.set(file, node);
    }
    return node;
  };

  return async (entry) => {
    const scan: SourceScan = { engines: new Set(), newest: 0 };
    const seen = new Set<string>();
    const pending = [entry];
    for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      const node = await load(file);
      if (!node) continue;
      scan.newest = Math.max(scan.newest, node.parsed.mtime);
      node.parsed.engines.forEach((engine) => scan.engines.add(engine));
      pending.push(...node.imports);
    }
    return scan;
  };
}
