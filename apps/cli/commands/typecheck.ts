/**
 * `npm run typecheck -- <project> [--json]`: the type check of a project's `src/`, `sheets/` and `game/`, a step of its own
 * (REND-03). The export does not type check; this does, incrementally, and remembers the answer in
 * `<project>/.diorama/typecheck.json`: a second run with nothing edited is answered from that stamp. `npm run check` runs the
 * same cached step. Exit 1 when the project has a type error.
 */

import { resolve } from 'node:path';
import pc from 'picocolors';
import { typecheckReportSchema, type TypecheckReport } from '@diorama/schema';
import { findProject, missingProject } from '../project.js';
import { typeCheckCached } from '../typecheck.js';

/** Throws an Error whose message is the whole report (the dispatcher prints it as `Error: ...` and exits 1). */
function refuse(message: string, hint?: string): never {
  throw new Error(hint ? `${message}\n${hint}` : message);
}

export async function runTypecheck(positionals: string[], flags: Record<string, string | true>): Promise<void> {
  const [name] = positionals;
  if (!name) refuse('a project name is required.', 'npm run typecheck -- <project>');
  const root = resolve(process.cwd());
  const ref = findProject(name, root);
  if (!ref) {
    const { message, hint } = missingProject(name, root);
    refuse(message, hint);
  }

  const result = await typeCheckCached(ref, root);
  const report: TypecheckReport = {
    project: ref.name,
    ok: result.projectErrors.length === 0,
    cached: result.cached === true,
    errors: result.projectErrors,
    engineErrors: result.otherErrors.length,
    ms: result.ms,
  };

  if (flags['json']) {
    const checked = typecheckReportSchema.safeParse(report);
    if (!checked.success) refuse('the type check report does not fit its schema.');
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (report.ok) {
    console.log(pc.green(`${ref.name}: no type errors`) + pc.gray(` (${report.cached ? 'from the stamp' : 'checked'}, ${(report.ms / 1000).toFixed(1)}s)`));
  } else {
    console.log(pc.red(`${ref.name}: ${report.errors.length} type error(s):`));
    for (const line of report.errors) console.log(`  ${line}`);
  }
  if (report.engineErrors > 0 && !flags['json']) {
    console.log(pc.yellow(`Warning: ${report.engineErrors} type error(s) outside the project, in the engine files it imports (not the project's to fix): ${result.otherErrors[0]}`));
  }
  process.exit(report.ok ? 0 : 1);
}
