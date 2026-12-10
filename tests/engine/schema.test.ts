/**
 * The strict JSON schemas (`@diorama/schema`, D-19): an unknown field or a wrong type is an error that carries a code, the
 * path of the field and a hint, and no input, however broken, makes the reader throw.
 */

import assert from 'node:assert/strict';
import { ALLOWED_CONFIG_KEYS } from '../../apps/cli/project.js';
import { formatIssues, parseJson, projectConfigSchema, type SchemaIssue } from '@diorama/schema';

console.log('🧪 Checking the JSON schemas ...\n');

const FILE = 'diorama.config.json';
const failed = (text: string): SchemaIssue[] => {
  const result = parseJson(text, projectConfigSchema, FILE);
  assert.equal(result.ok, false, `${JSON.stringify(text)} must be refused`);
  return result.ok ? [] : result.issues;
};

// A valid config reads, whatever its key order (the ordering edge: order never changes whether it validates).
const good = parseJson('{"outDir":"out","scale":2}', projectConfigSchema, FILE);
assert.deepEqual(good, { ok: true, value: { outDir: 'out', scale: 2 } });
assert.equal(parseJson('{"gap":1,"cols":4}', projectConfigSchema, FILE).ok, true);
assert.equal(parseJson('{"cols":4,"gap":1}', projectConfigSchema, FILE).ok, true);
assert.equal(parseJson('{"format":"jpeg","scale":0.5}', projectConfigSchema, FILE).ok, true);

// The adjacency edge: a key that differs from a known one only in case is unknown, and the hint names the allowed keys.
const adjacent = failed('{"outdir":"x"}');
assert.equal(adjacent.length, 1);
assert.equal(adjacent[0].code, 'schema.unknown-key');
assert.deepEqual(adjacent[0].path, ['outdir']);
for (const key of ['outDir', 'scale', 'format', 'cols', 'gap']) assert.ok(adjacent[0].hint.includes(key), `the hint names ${key}: ${adjacent[0].hint}`);
assert.ok(adjacent[0].hint.includes('did you mean "outDir"'), `the hint says which key was meant: ${adjacent[0].hint}`);

// A wrong type is named with what was expected and what came.
const wrong = failed('{"scale":"2"}');
assert.deepEqual(wrong.map(i => [i.code, i.path.join('.')]), [['schema.wrong-type', 'scale']]);
assert.ok(wrong[0].hint.includes('a number') && wrong[0].hint.includes('a string'), wrong[0].hint);
assert.equal(failed('{"scale":0}')[0].code, 'schema.invalid-value');
assert.equal(failed('{"format":"gif"}')[0].code, 'schema.invalid-value');
assert.equal(failed('{"cols":1.5}')[0].code, 'schema.wrong-type');

// The empty edge: nothing readable is an issue, never an exception.
assert.deepEqual(failed('').map(i => i.code), ['schema.empty']);
assert.deepEqual(failed('  \n').map(i => i.code), ['schema.empty']);
const broken = failed('{');
assert.deepEqual(broken.map(i => i.code), ['schema.not-json']);
assert.ok(broken[0].hint.length > 0, 'the parser says what is wrong');
for (const text of ['null', '[]', '3', '"x"', 'true']) {
  const issues = failed(text);
  assert.deepEqual(issues.map(i => [i.code, i.path.length]), [['schema.wrong-type', 0]], `${text} is not an object`);
}
assert.equal(parseJson('{}', projectConfigSchema, FILE).ok, true, 'every key of the config is optional');

// Issues are listed in the document's order, not the schema's.
const ordered = failed('{"zeta":1,"scale":"a","alpha":2,"gap":-1}');
assert.deepEqual(ordered.map(i => i.path[0]), ['zeta', 'scale', 'alpha', 'gap']);
assert.deepEqual(failed('{"gap":-1,"scale":"a"}').map(i => i.path[0]), ['gap', 'scale']);
assert.deepEqual(failed('{"scale":"a","gap":-1}').map(i => i.path[0]), ['scale', 'gap']);

// The keys the CLI lists as allowed are the schema's.
assert.deepEqual(Object.keys(projectConfigSchema.shape).sort(), [...ALLOWED_CONFIG_KEYS].sort());

// What the command prints.
assert.deepEqual(formatIssues(FILE, wrong), ['diorama.config.json: scale: expected a number, got a string [schema.wrong-type]']);
assert.deepEqual(formatIssues(FILE, failed('[]')), ['diorama.config.json: (root): expected an object, got an array [schema.wrong-type]']);
assert.ok(formatIssues(FILE, adjacent)[0].startsWith('diorama.config.json: outdir: ') && formatIssues(FILE, adjacent)[0].endsWith('[schema.unknown-key]'));

console.log('✅ schema checks passed');
