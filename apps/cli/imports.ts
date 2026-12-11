/**
 * How a source file's imports are found and followed, apart from the disk: the pattern scanner and the resolution rule.
 * The stale badge (apps/cli/sources.ts, which reads files) and the render cache's closure (apps/cli/render/closure.ts, which takes
 * its reads as injected functions) both use these, so a sheet's key and its freshness see the same imports. No `node:fs` here:
 * the local server may use them through its workspace.
 */

import { dirname, posix } from 'node:path';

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
