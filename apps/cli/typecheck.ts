/**
 * Diorama - the type check of one project, a step of its own (REND-03): `npm run typecheck` and `npm run check` run it, the export does not.
 *
 * It compiles the project's `src/`, `sheets/` and `game/` (and what they import: the engine, and the packages a game plays the
 * exports with) with the repository's tsconfig.json, in this process, instead of type checking the whole repository: about 2 s for
 * the sample against about 5 s for `tsc -p .`. The program is incremental (`<project>/.diorama/typecheck.tsbuildinfo`), and the
 * result is stamped with a content key (apps/cli/typecheck-stamp.ts), so a run with nothing edited answers from the stamp without
 * starting the compiler. The errors in the project's files are the project's; errors elsewhere (the engine's and the packages'
 * files the project imports) are counted apart, because they are not the project's to fix.
 */

import { mkdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { LAYOUT, type ProjectRef } from './project.js';
import { nodeSourceReader } from './render/node-store.js';
import { BUILD_INFO_FILE, readTypecheckStamp, typecheckKeyOf, writeTypecheckStamp } from './typecheck-stamp.js';

export interface TypeCheckResult {
  /** One line per error in the project's files: `examples/x/src/a.ts(3,5): error TS2322: ...` (the format of tsc). */
  projectErrors: string[];
  /** The same for errors outside the project (the engine and package files it imports, the compiler options). */
  otherErrors: string[];
  /** Source files the program read (the project's, the engine's and the libraries'). */
  files: number;
  /** How long the check took, in milliseconds. */
  ms: number;
  /** True when the answer is the stamp's: the sources are the ones it was made on and the compiler did not run. */
  cached?: boolean;
}

/** A diagnostic as one line, in tsc's own format, with the path from the repository root. */
function formatDiagnostic(d: ts.Diagnostic, repo: string): string {
  const message = ts.flattenDiagnosticMessageText(d.messageText, ' ');
  if (!d.file || d.start === undefined) return `error TS${d.code}: ${message}`;
  const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
  const path = relative(repo, d.file.fileName).split(sep).join('/');
  return `${path}(${line + 1},${character + 1}): error TS${d.code}: ${message}`;
}

/** Type checks a project's `src/`, `sheets/` and (unless `game: false`) `game/` with the repository's compiler options, incrementally. Always compiles; `typeCheckCached` answers from the stamp first. */
export function typeCheckProject(project: ProjectRef, repo = process.cwd(), options: { game?: boolean } = {}): TypeCheckResult {
  const start = Date.now();
  const configFile = resolve(repo, 'tsconfig.json');
  const read = ts.readConfigFile(configFile, ts.sys.readFile);
  if (read.error) return { projectErrors: [], otherErrors: [formatDiagnostic(read.error, repo)], files: 0, ms: Date.now() - start };
  // The repository's options, with only this project's code as roots.
  const places = options.game === false ? [LAYOUT.src, LAYOUT.sheets] : [LAYOUT.src, LAYOUT.sheets, LAYOUT.game];
  const include = places.map(place => `${project.rel}/${place}/**/*`);
  const parsed = ts.parseJsonConfigFileContent({ ...read.config, include, files: undefined }, ts.sys, repo, undefined, configFile);
  // The incremental state lives in the project's local-state folder; with noEmit, `emit` writes only that file.
  const tsBuildInfoFile = resolve(project.dir, BUILD_INFO_FILE);
  mkdirSync(resolve(project.dir, '.diorama'), { recursive: true });
  const compilerOptions: ts.CompilerOptions = { ...parsed.options, noEmit: true, incremental: true, tsBuildInfoFile };
  const builder = ts.createIncrementalProgram({ rootNames: parsed.fileNames, options: compilerOptions, host: ts.createIncrementalCompilerHost(compilerOptions) });
  const program = builder.getProgram();
  const projectDir = resolve(repo, project.rel) + sep;
  const projectErrors: string[] = [];
  const otherErrors: string[] = [];
  // The builder's own diagnostics, not getPreEmitDiagnostics(program): they come from the cache of the last run for every file that did not change.
  const diagnostics = [
    ...builder.getConfigFileParsingDiagnostics(),
    ...builder.getOptionsDiagnostics(),
    ...builder.getGlobalDiagnostics(),
    ...builder.getSyntacticDiagnostics(),
    ...builder.getSemanticDiagnostics(),
  ];
  builder.emit();
  const seen = new Set<string>();
  for (const d of diagnostics) {
    if (d.category !== ts.DiagnosticCategory.Error) continue;
    const line = formatDiagnostic(d, repo);
    if (seen.has(line)) continue;
    seen.add(line);
    const inProject = d.file !== undefined && resolve(d.file.fileName).startsWith(projectDir);
    (inProject ? projectErrors : otherErrors).push(line);
  }
  return { projectErrors, otherErrors, files: program.getSourceFiles().length, ms: Date.now() - start };
}

/**
 * The type check as a cached step (`game/` included): when the stamp's key is the key of the sources as they are now, its result
 * is returned with `cached: true` and nothing is compiled; otherwise the incremental check runs and the stamp is rewritten.
 * A stamp that does not parse counts as none.
 */
export async function typeCheckCached(project: ProjectRef, repo = process.cwd()): Promise<TypeCheckResult> {
  const start = Date.now();
  const key = await typecheckKeyOf(project, nodeSourceReader(repo));
  const stamp = await readTypecheckStamp(project);
  if (stamp && stamp.key === key) return { projectErrors: stamp.errors, otherErrors: stamp.otherErrors, files: 0, ms: Date.now() - start, cached: true };
  const result = typeCheckProject(project, repo);
  await writeTypecheckStamp(project, { version: 1, key, ok: result.projectErrors.length === 0, errors: result.projectErrors, otherErrors: result.otherErrors });
  return { ...result, ms: Date.now() - start, cached: false };
}
