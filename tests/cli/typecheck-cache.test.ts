/**
 * REND-03: the export runs no type check, and the type check is a cached step of its own (`npm run typecheck`, shared with
 * `npm run check`). A copy of the primitives fixture is made as a project of its own (git-ignored `examples/zz-typecheck-*`),
 * given a type error that still runs, and brought through export, typecheck (cold, from the stamp, after an edit) and check.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cli } from './helpers';

console.log('🧪 Checking that the export runs no type check and that the type check is a cached step...\n');

const SOURCE = resolve('tests/fixtures/primitives');
const made: string[] = [];

/** `apps/cli/export.ts` as the npm script runs it, without colors. Never throws. */
const exportRun = (...args: string[]) => spawnSync(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), resolve('apps/cli/export.ts'), ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined } });
let counter = 0;

/** The fixture as a project of its own: nothing of the repository's fixtures is written to. */
function makeProject(): { name: string; rel: string; dir: string } {
  const name = `zz-typecheck-${process.pid}-${counter++}`;
  const dir = resolve('examples', name);
  cpSync(SOURCE, dir, { recursive: true, filter: (from) => !/[\\/](assets|review|\.diorama)([\\/]|$)/.test(from) });
  made.push(dir);
  return { name, rel: `examples/${name}`, dir };
}

/** A type error that still runs: the annotation is wrong, the value is fine. */
const TYPE_ONLY_ERROR = "\nexport const zzWrongAnnotation: number = 'a string';\n";

// A run stopped half way leaves its copy behind (git-ignored): one cli test runs at a time, so any found goes.
for (const entry of readdirSync('examples')) if (entry.startsWith('zz-typecheck-')) rmSync(resolve('examples', entry), { recursive: true, force: true });

try {
  const project = makeProject();
  const shapes = resolve(project.dir, 'src', 'shapes.ts');
  const clean = readFileSync(shapes, 'utf8');
  writeFileSync(shapes, clean + TYPE_ONLY_ERROR, 'utf8');
  const typecheck = () => {
    const result = cli(['typecheck', project.rel, '--json']);
    return { ...result, report: result.stdout.trim().startsWith('{') ? JSON.parse(result.stdout) : null };
  };

  // Test 1 (tracer): the export of a project with a type-only error runs, says where the type check is, and times no type check.
  const exported = exportRun(project.rel, 'props/cube', '--timings');
  assert.equal(exported.status, 0, `a type-only error must not stop the export: ${exported.stdout} ${exported.stderr}`);
  assert.ok(existsSync(resolve(project.dir, 'assets', 'props', 'cube.png')), 'the sheet is written');
  assert.equal([...exported.stdout.matchAll(/npm run typecheck -- \S+/g)].length, 1, `one line names the command: ${exported.stdout}`);
  assert.ok(exported.stdout.includes(`npm run typecheck -- ${project.name}`) && /not checked/i.test(exported.stdout), `the line says the types are unchecked: ${exported.stdout}`);
  const timingKeys = exported.stderr.split('\n').filter((line) => line.startsWith('{"timing"')).map((line) => JSON.parse(line).timing);
  assert.deepEqual(timingKeys.sort(), ['browser', 'render', 'server', 'write'], 'the export times no type check');

  // Test 2: the cached step. It fails on the error, lists it in tsc's line format, and answers from its stamp when nothing is edited.
  const first = typecheck();
  assert.equal(first.code, 1, `typecheck must fail on the type error: ${first.stdout} ${first.stderr}`);
  assert.equal(first.report.ok, false);
  assert.equal(first.report.cached, false, 'the first run compiles');
  assert.equal(first.report.errors.length, 1);
  assert.ok(first.report.errors[0].startsWith(`${project.rel}/src/shapes.ts(`) && first.report.errors[0].includes('error TS2322'), `the error is in tsc's line format: ${first.report.errors[0]}`);
  assert.ok(existsSync(resolve(project.dir, '.diorama', 'typecheck.json')) && existsSync(resolve(project.dir, '.diorama', 'typecheck.tsbuildinfo')), 'the stamp and the incremental state are written under .diorama/');
  const second = typecheck();
  assert.equal(second.code, 1, 'the cached answer is still a failure');
  assert.equal(second.report.cached, true, 'a second run with no edit is answered from the stamp');
  assert.deepEqual(second.report.errors, first.report.errors, 'with the same errors');
  assert.ok(second.report.ms < 300, `the stamp answers in under 0.3 s: ${second.report.ms} ms`);
  // The export now says how many errors the stamp holds, in one line.
  const withStamp = exportRun(project.rel, 'props/cube', '--json');
  assert.equal(withStamp.status, 0, 'the export still runs');
  const exportReport = JSON.parse(withStamp.stdout);
  assert.deepEqual([exportReport.typeCheck, exportReport.typeErrors.length], ['failed', 1], 'the report carries what the stamp says');
  assert.ok(withStamp.stderr.includes('1 type error(s): npm run typecheck'), `and one line says so: ${withStamp.stderr}`);

  // An edit of one byte makes the stamp stale: the next run compiles again, and the incremental state is used.
  writeFileSync(shapes, clean + TYPE_ONLY_ERROR + ' ', 'utf8');
  const edited = typecheck();
  assert.equal(edited.report.cached, false, 'one edited byte makes the stamp stale');
  assert.equal(edited.report.errors.length, 1);
  // A hand-edited stamp is the same as none.
  writeFileSync(resolve(project.dir, '.diorama', 'typecheck.json'), '{ "version": 1, "ok": true }', 'utf8');
  assert.equal(typecheck().report.cached, false, 'a stamp that does not fit its schema is not trusted');

  // The theme reads the style lock as JSON: an edit to a file at the project root makes the stamp stale too.
  assert.equal(typecheck().report.cached, true, 'the stamp is fresh again after the run');
  const lockFile = resolve(project.dir, 'style.lock.json');
  const lockText = readFileSync(lockFile, 'utf8');
  writeFileSync(lockFile, `${lockText}\n`, 'utf8');
  assert.equal(typecheck().report.cached, false, 'an edit to style.lock.json makes the stamp stale');
  writeFileSync(lockFile, lockText, 'utf8');

  // Test 3: check shares the cached step and fails on the type error, then passes once it is fixed.
  const failed = cli(['check', project.rel, '--json']);
  const failedReport = JSON.parse(failed.stdout);
  assert.equal(failed.code, 1, 'check fails on the type error');
  assert.equal(failedReport.projectErrors.length, 1, `check lists it: ${failed.stdout}`);
  writeFileSync(shapes, clean, 'utf8');
  const fixed = cli(['check', project.rel, '--json']);
  assert.equal(JSON.parse(fixed.stdout).projectErrors.length, 0, `check passes the types once the error is fixed: ${fixed.stdout}`);
  const stamped = typecheck();
  assert.deepEqual([stamped.code, stamped.report.ok, stamped.report.cached], [0, true, true], 'and check left the stamp the step answers from');

  // Test 4: a sheet that throws at run time still fails the export, with its own message.
  const boomed = makeProject();
  mkdirSync(resolve(boomed.dir, 'sheets', 'props'), { recursive: true });
  writeFileSync(resolve(boomed.dir, 'sheets', 'props', 'boom.ts'), "import { defineAsset } from '@diorama/core';\n\nexport default defineAsset({\n  width: 16,\n  height: 16,\n  scale: 1,\n  render() {\n    throw new Error('zz boom from the sheet');\n  },\n});\n", 'utf8');
  const boom = exportRun(boomed.rel, 'props/boom');
  assert.notEqual(boom.status, 0, 'a sheet that throws fails the export');
  assert.ok((boom.stdout + boom.stderr).includes('zz boom from the sheet'), `with its own message: ${boom.stdout} ${boom.stderr}`);
} finally {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
}

console.log('✨ typecheck cache tests passed.\n');
