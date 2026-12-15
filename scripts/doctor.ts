/**
 * Environment check for Diorama.
 *
 * Verifies what the export pipeline and the test suite need (Node.js, the installed dependencies, and the four
 * engine packages `@diorama/core`, `@diorama/draw`, `@diorama/volume` and `@diorama/rig`), and prints the command that
 * fixes each failure. Exits with code 1 if any check fails.
 *
 * It also says, for each art direction, which backend draws it and whether that backend can run here. The browser is not
 * installed with Diorama: it is fetched on the first render (apps/cli/render/browser.ts), so a missing one is a note, never
 * a failure.
 *
 *   npm run doctor
 */

import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { packageEnginesSchema, parseJson } from '@diorama/schema';
import { directions } from '../apps/cli/direction-registry.js';

interface Check {
  label: string;
  ok: boolean;
  fix?: string;
}

const checks: Check[] = [];
/** What the environment says without it being a problem: printed, never counted as a failure. */
const notes: string[] = [];
const add = (label: string, ok: boolean, fix?: string) => checks.push({ label, ok, fix });

// 1. Node version (package.json "engines" is >=26).
const [major] = process.versions.node.split('.').map(Number);
add(`Node.js ${process.versions.node} (requires >= 26)`, major >= 26, 'Install Node.js 26 or newer from https://nodejs.org');

// 2. Dependencies declared in package.json are installed.
// package.json is npm's file, not a Diorama format: it is read loosely (packageEnginesSchema), only to know what is declared.
const read = parseJson(readFileSync(resolve('package.json'), 'utf8'), packageEnginesSchema, 'package.json');
if (!read.ok) add('package.json is readable', false, read.lines.join('\n'));
const pkg = read.ok ? read.value : {};
const declared = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
const missing = declared.filter(name => !existsSync(resolve('node_modules', name, 'package.json')));
add(`Dependencies installed (${declared.length} declared)`, missing.length === 0, missing.length ? 'Run: npm install' : undefined);

// 3. The backend of each art direction, and whether it can run here. Chromium is fetched by the first render, so its absence is a note.
let chromiumPath = '';
try {
  chromiumPath = (await import('playwright')).chromium.executablePath();
} catch {
  chromiumPath = '';
}
for (const direction of Object.values(directions)) {
  if (direction.backend === 'chromium') {
    const here = chromiumPath !== '' && existsSync(chromiumPath);
    notes.push(
      here
        ? `direction ${direction.id}: drawn in Chromium, which is installed (${chromiumPath})`
        : `direction ${direction.id}: drawn in Chromium, which is not installed here: the first render fetches it (about 300 MB), or run: npx playwright install chromium`,
    );
  }
}

// 4. TypeScript configuration present.
const tsconfigPath = resolve('tsconfig.json');
add('tsconfig.json present', existsSync(tsconfigPath), 'The repository is incomplete: restore tsconfig.json');

// 5. The engine packages: what projects import. Each is a workspace package (packages/<name>), linked into
// node_modules/@diorama/<name> by npm install, with its entry file present.
const MODULES = ['core', 'draw', 'volume', 'rig'];
for (const name of MODULES) {
  const spec = `@diorama/${name}`;
  const entry = `packages/${name}/src/index.ts`;
  const link = resolve('node_modules', '@diorama', name);
  const present = existsSync(resolve(entry));
  let linked = false;
  try {
    linked = lstatSync(link).isSymbolicLink() && realpathSync(link) === realpathSync(resolve('packages', name));
  } catch {
    linked = false;
  }
  add(
    `${spec} -> ${entry}`,
    linked && present,
    !present ? `The repository is incomplete: restore ${entry}` : 'Run: npm install (it links the workspace packages into node_modules/@diorama)',
  );
}

let failed = 0;
for (const check of checks) {
  if (check.ok) {
    console.log(`  ok    ${check.label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${check.label}`);
    if (check.fix) console.log(`        -> ${check.fix}`);
  }
}

for (const note of notes) console.log(`  note  ${note}`);

console.log(failed === 0 ? '\nEnvironment is ready.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
