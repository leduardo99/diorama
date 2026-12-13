/**
 * The strict JSON schemas (`@diorama/schema`, D-19): an unknown field or a wrong type is an error that carries a code, the
 * path of the field and a hint, and no input, however broken, makes the reader throw.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ContractError, readSheet } from '@diorama/runtime';
import { ALLOWED_CONFIG_KEYS } from '../../apps/cli/project.js';
import {
  atlasMetaReadSchema, benchReportSchema, deleteBodySchema, deleteProjectBodySchema, formatIssues, jobRequestSchema, progressLineSchema, restoreBodySchema, restoreProjectBodySchema, trashManifestSchema, recentListSchema, serverEventSchema, importMapSchema, jsonValueSchema, lockSchema, manifestSchema, outfitSchema, packageEnginesSchema, parseJson, projectConfigSchema, sceneSchema, trimProofSchema, validate, validateAtlas,
  type SchemaIssue,
} from '@diorama/schema';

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

// --- Atlases: every role, strict ---------------------------------------------------------------------------------------

/** Every JSON file under the folders that exist: the runtime's fixtures are committed, the exports are there after `npm run export`. */
function jsonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? jsonFiles(join(dir, entry.name)) : entry.name.endsWith('.json') ? [join(dir, entry.name)] : []));
}
const read = (file: string): any => JSON.parse(readFileSync(file, 'utf8'));
const atlasFiles = ['tests/runtime/fixtures', 'examples/soulkeeper/assets', 'tests/fixtures/primitives/assets'].flatMap(jsonFiles);
assert.ok(atlasFiles.length >= 30, `the committed fixtures are atlases of every role: ${atlasFiles.length}`);
for (const file of atlasFiles) {
  const result = validateAtlas(read(file));
  assert.ok(result.ok, `${file} validates: ${result.ok ? '' : formatIssues(file, result.issues).join('\n')}`);
}
const roles = new Set(atlasFiles.map(f => read(f).meta.data?.role));
for (const role of ['character', 'icon', 'vfx', 'scene', 'ui']) assert.ok(roles.has(role), `the fixtures cover the ${role} role`);
// The sample's export (when it is there) adds the gear and the scenery roles.
if (existsSync('examples/soulkeeper/assets')) for (const role of ['gear', 'prop', 'door', 'wall', 'tile', 'fence', 'decal']) assert.ok(roles.has(role), `the sample's export covers the ${role} role`);

const burst = read('tests/runtime/fixtures/vfx/soul-burst.json');
const withMeta = (change: Record<string, unknown>) => ({ ...burst, meta: { ...burst.meta, ...change } });
const issuesOf = (value: unknown): SchemaIssue[] => {
  const result = validateAtlas(value);
  assert.equal(result.ok, false);
  return result.ok ? [] : result.issues;
};
const wrongCount = issuesOf(withMeta({ frameCount: '3' }));
assert.deepEqual(wrongCount.map(i => [i.code, i.path.join('.')]), [['schema.wrong-type', 'meta.frameCount']]);
const extra = issuesOf(withMeta({ extra: 1 }));
assert.deepEqual(extra.map(i => [i.code, i.path.join('.')]), [['schema.unknown-key', 'meta.extra']]);
assert.ok(extra[0].hint.includes('frameCount') && extra[0].hint.includes('Allowed keys'), extra[0].hint);
assert.deepEqual(issuesOf({ ...burst, extra: 1 }).map(i => [i.code, i.path.join('.')]), [['schema.unknown-key', 'extra']], 'the top level is strict too');
// Inside meta.data the role tells which fields are allowed, and the path goes to the field.
const inData = (data: Record<string, unknown>) => issuesOf(withMeta({ data: { ...burst.meta.data, ...data } }));
assert.deepEqual(inData({ bogus: 1 }).map(i => [i.code, i.path.join('.')]), [['schema.unknown-key', 'meta.data.bogus']]);
assert.deepEqual(inData({ effect: { ...burst.meta.data.effect, frames: 'x' } }).map(i => [i.code, i.path.join('.')]), [['schema.wrong-type', 'meta.data.effect.frames']]);
assert.deepEqual(inData({ effect: { ...burst.meta.data.effect, layer: 'sky' } }).map(i => i.code), ['schema.invalid-value']);
assert.deepEqual(inData({ states: ['a'] }).map(i => i.path.join('.')), ['meta.data.states'], 'a field of another role is refused');
// A required key left out is `missing`; an empty or odd document is an issue, never an exception.
const { image: _image, ...noImage } = burst.meta;
assert.deepEqual(issuesOf({ ...burst, meta: noImage }).map(i => [i.code, i.path.join('.')]), [['schema.missing', 'meta.image']]);
for (const odd of [undefined, null, [], 'x', 3, {}, { meta: null }, { meta: {}, frames: [] }]) assert.equal(validateAtlas(odd).ok, false, `${JSON.stringify(odd)} is not an atlas`);
// A sheet whose data has no role of the engine's keeps it open: it is the game's own.
assert.ok(validateAtlas(withMeta({ data: { role: 'quest-marker', color: 'red' } })).ok);
assert.ok(validateAtlas(withMeta({ data: { note: 'free' } })).ok);
assert.equal(validateAtlas(withMeta({ data: { role: 'quest-marker' }, extra: 1 })).ok, false, 'meta stays strict beside it');
// Packed sheets and group sheets write fields of their own.
assert.ok(validateAtlas({ meta: { ...burst.meta, trimmed: true, pages: ['a.png', 'a.1.png'] }, frames: { f: { x: 0, y: 0, width: 1, height: 1, page: 1, ox: 2, oy: 3, cellW: 4, cellH: 5 } } }).ok);
assert.ok(validateAtlas({ meta: { project: 'p', mode: 'grid', itemCount: 2, gap: 1, cols: 2, rows: 1, width: 4, height: 2, scale: 1, format: 'png', image: 'icons-grid.png' }, frames: {} }).ok);

// The runtime reads the same strictness at its top level and in `meta` (it imports no zod), with the same codes.
const refusal = (json: unknown): ContractError => {
  try {
    readSheet('vfx/soul-burst', json);
  } catch (error) {
    assert.ok(error instanceof ContractError);
    return error;
  }
  assert.fail('the runtime must refuse this atlas');
};
assert.equal(refusal({ ...burst, extra: 1 }).code, 'schema.unknown-key');
assert.equal(refusal(withMeta({ extra: 1 })).code, 'schema.unknown-key');
assert.equal(refusal(withMeta({ frameCount: '3' })).code, 'schema.wrong-type');
assert.ok(refusal(withMeta({ extra: 1 })).hint.includes('extra') && refusal(withMeta({ extra: 1 })).message.startsWith('vfx/soul-burst: '));
assert.deepEqual(readSheet('vfx/soul-burst', burst).warnings, []);
const newer = readSheet('vfx/soul-burst', { ...withMeta({ extra: 1, data: { ...burst.meta.data, contract: 3 } }), top: 1 });
assert.match(newer.warnings[0], /written for contract 3, read as contract 2/, 'an atlas for a newer contract is read with a warning, not refused');

// --- The other files Diorama reads ---------------------------------------------------------------------------------------

/** Accepts the document, and refuses it with one more key at `where`. */
function strict(schema: Parameters<typeof validate>[1], document: any, where: (string | number)[], name: string): void {
  assert.deepEqual(validate(document, schema), { ok: true, value: document }, `${name} accepts a real file`);
  const copy = structuredClone(document);
  let at = copy;
  for (const key of where) at = at[key];
  at.bogus = 1;
  const refused = validate(copy, schema);
  assert.ok(!refused.ok, `${name} refuses an unknown key`);
  if (!refused.ok) assert.deepEqual([refused.issues[0].code, refused.issues[0].path], ['schema.unknown-key', [...where, 'bogus']], name);
}
strict(manifestSchema, read('tests/gate/exports-manifest.json'), [], 'the exports manifest');
strict(lockSchema, { pid: 4242, startedAt: '2026-01-01T00:00:00.000Z', command: 'npm run example -- soulkeeper' }, [], 'the example lock');
strict(outfitSchema, { base: 'guard', materials: { metal: 'steel' }, pieces: [{ part: 'helm', slot: 'head' }, { part: 'pauldron', slot: 'shoulder', side: -1, options: { size: 2 }, materials: { metal: 'gold' }, id: 'p', on: 'helm', hidden: true }] }, ['pieces', 0], 'an outfit');
strict(sceneSchema, { cols: 2, rows: 2, floor: [[null, 'stone'], ['stone', null]], walls: [[null, 'wall'], [{ piece: 'wall', variant: 1, height: 'door', options: { a: 1 } }, null]], props: [{ piece: 'crate', col: 0, row: 0, dir: 1, variant: 0, state: 'open', edge: 'N', options: {} }], materials: { wood: 'oak' }, options: { crate: { size: 2 } }, figures: [{ col: 1, row: 1 }] }, ['props', 0], 'a scene');
strict(importMapSchema, { imports: { phaser: 'https://cdn.example/phaser.js' }, scopes: { 'https://cdn.example/': { a: './a.js' } }, integrity: { 'https://cdn.example/phaser.js': 'sha384-x' } }, [], 'an import map');
assert.equal(validate({ imports: { phaser: 1 } }, importMapSchema).ok, false, 'an import map maps names to strings');
strict(trimProofSchema, { sheets: { 'props/cube': { pixels: 'a', atlas: null, size: '2x2' } }, classes: ['props|prop|-|-|0|-|no|no|no|no'] }, ['sheets', 'props/cube'], 'a trim proof');
strict(benchReportSchema, read('docs/perf/baseline.json'), ['environment'], 'a bench report');
assert.ok(validate({ name: 'x', version: '1.0.0', engines: { node: '>=26' }, scripts: { a: 'b' }, anything: [1] }, packageEnginesSchema).ok, 'npm\'s package.json is read loosely: only engines, version and dependencies are picked');
assert.equal(validate({ engines: { node: 26 } }, packageEnginesSchema).ok, false);
for (const [name, schema] of Object.entries({ manifestSchema, lockSchema, outfitSchema, sceneSchema, importMapSchema, trimProofSchema, benchReportSchema })) {
  for (const odd of ['', 'null', '[]', '{', '3']) assert.equal(parseJson(odd, schema, name).ok, false, `${name} refuses ${JSON.stringify(odd)} without throwing`);
}

assert.deepEqual(parseJson('{"b":1,"a":[1,null]}', jsonValueSchema, 'any.json'), { ok: true, value: { b: 1, a: [1, null] } }, 'any JSON, key order kept');
assert.equal(parseJson('', jsonValueSchema, 'any.json').ok, false);

// The viewer's JSON: the server's events (SSE) and what it keeps in the browser. The schema and the server's `ServerEvent` type
// are held to each other both ways in tests/runtime/contract.test.ts, which compiles itself.
const sampleJob = { id: 'job-1', command: 'export', project: 'demo', subpaths: [], state: 'queued', queuedAt: '2026-01-01T00:00:00.000Z' };
const sampleEvents: unknown[] = [
  { event: 'job.queued', data: { job: sampleJob } },
  { event: 'job.started', data: { job: { ...sampleJob, state: 'running', startedAt: 't1', progress: { done: 0, total: 3 } } } },
  { event: 'job.progress', data: { id: 'job-1', progress: { done: 1, total: 3, current: 'props/crate' } } },
  { event: 'job.finished', data: { job: { ...sampleJob, state: 'succeeded', finishedAt: 't2', output: 'ok' } } },
  { event: 'catalog.changed', data: { projects: ['demo'] } },
  { event: 'example.changed', data: { running: true, startedAt: 't3' } },
  { event: 'example.changed', data: { running: false } },
];
for (const event of sampleEvents) assert.deepEqual(validate(event, serverEventSchema), { ok: true, value: event }, `a server event is read: ${JSON.stringify(event)}`);
const refusedEvent = (event: unknown, code: string, path: (string | number)[]) => {
  const result = validate(event, serverEventSchema);
  assert.equal(result.ok, false, `${JSON.stringify(event)} must be refused`);
  if (!result.ok) assert.deepEqual([result.issues[0].code, result.issues[0].path], [code, path], JSON.stringify(event));
};
refusedEvent({ event: 'job.progress', data: { id: 'job-1', progress: { done: 1, total: 3 }, extra: 1 } }, 'schema.unknown-key', ['data', 'extra']);
refusedEvent({ event: 'job.progress', data: { id: 'job-1', progress: { done: '1', total: 3 } } }, 'schema.wrong-type', ['data', 'progress', 'done']);
refusedEvent({ event: 'job.queued', data: { job: { ...sampleJob, command: 'rm-rf' } } }, 'schema.invalid-value', ['data', 'job', 'command']);
refusedEvent({ event: 'job.started', data: { job: { ...sampleJob, state: 'paused' } } }, 'schema.invalid-value', ['data', 'job', 'state']);
refusedEvent({ event: 'catalog.changed', data: {} }, 'schema.missing', ['data', 'projects']);
refusedEvent({ event: 'job.gone', data: {} }, 'schema.invalid-value', ['event']);
for (const odd of [null, [], 3, 'job.queued', {}]) assert.equal(validate(odd, serverEventSchema).ok, false, `${JSON.stringify(odd)} is no server event`);

// The playground's recent list: the keys of the pieces last placed.
assert.equal(validate(['crate', 'door'], recentListSchema).ok, true);
assert.equal(validate([], recentListSchema).ok, true);
for (const odd of [{}, 'crate', [1], [['a']], [null], null]) assert.equal(validate(odd, recentListSchema).ok, false, `${JSON.stringify(odd)} is no recent list`);
const badRecent = validate(['a', 2], recentListSchema);
assert.ok(!badRecent.ok && badRecent.issues[0].code === 'schema.wrong-type' && badRecent.issues[0].path[0] === 1, 'a wrong entry is named by its index');

// The local API's bodies, its trash manifest and the progress lines (apps/server): the delete and restore bodies are strict, a job request
// is typed on what its command reads and open to the rest of the viewer's form.
assert.equal(validate({ project: 'demo', subpath: 'a/b.png', deleteSheet: true }, deleteBodySchema).ok, true);
for (const [odd, code] of [
  [{ project: 'demo', subpath: 'a.png', extra: 1 }, 'schema.unknown-key'],
  [{ project: 'demo' }, 'schema.missing'],
  [{ project: 'demo', subpath: 5 }, 'schema.wrong-type'],
  [{ project: 'demo', subpath: 'a.png', deleteSheet: 'yes' }, 'schema.wrong-type'],
] as const) {
  const read = validate(odd, deleteBodySchema);
  assert.ok(!read.ok && read.issues[0].code === code, `${JSON.stringify(odd)} is refused as ${code}`);
}
for (const odd of [null, [], 'x', 3]) assert.equal(validate(odd, restoreBodySchema).ok, false, `${JSON.stringify(odd)} is no restore body`);
assert.equal(validate({ project: 'demo', trashId: 'x' }, restoreBodySchema).ok && validate({ project: 'demo' }, deleteProjectBodySchema).ok && validate({ project: 'demo', trashId: 'x' }, restoreProjectBodySchema).ok, true);
assert.equal(validate({ project: 'demo', trashId: 'x', extra: 1 }, restoreProjectBodySchema).ok, false);
// A job request carries only the fields its command reads: the "New" dialog's whole form is refused, field by field.
const formFields = { name: '', style: false, genre: '', character: '80', project: 'demo', subpath: 'props/crate', engine: 'volume', size: '64x64', frames: '1', fps: '6', directions: '', skeleton: 'humanoid', clip: '', exportNow: true, sheet: '', gap: '', cols: '', both: false, mockup: false };
for (const command of ['new-project', 'new-asset', 'export']) {
  const read = validate({ ...formFields, command, name: 'game' }, jobRequestSchema);
  assert.ok(!read.ok && read.issues.some((issue) => issue.code === 'schema.unknown-key' && issue.path[0] === 'exportNow'), `the whole form is no ${command}`);
}
assert.equal(validate({ command: 'export', project: 'demo', subpath: 'props/', mockup: false }, jobRequestSchema).ok, true, 'an export with its own fields');
assert.equal(validate({ command: 'example' }, jobRequestSchema).ok, true);
for (const [odd, code, path] of [
  [{}, 'schema.invalid-value', ['command']],
  [{ command: 'rm' }, 'schema.invalid-value', ['command']],
  [{ command: 'export' }, 'schema.missing', ['project']],
  [{ command: 'export', project: 'demo', subpaths: 'props/' }, 'schema.wrong-type', ['subpaths']],
  [{ command: 'gear-items', project: 'demo', force: 1 }, 'schema.wrong-type', ['force']],
  [{ command: 'new-asset', project: 'demo', subpath: 'a', engine: 'raw', frames: '1' }, 'schema.invalid-value', ['engine']],
  [{ command: 'new-outfit-character', project: 'demo', name: 'x', from: 'y', outfit: {} }, 'schema.missing', ['outfit', 'materials']],
] as const) {
  const read = validate(odd, jobRequestSchema);
  assert.ok(!read.ok, `${JSON.stringify(odd)} is refused`);
  assert.ok(read.issues.some((issue) => issue.code === code && JSON.stringify(issue.path) === JSON.stringify(path)), `${JSON.stringify(odd)}: ${code} at ${path.join('.')}, got ${JSON.stringify(read.issues)}`);
}
const manifest = { id: 'a', project: 'demo', root: 'projects', subpath: 'a.png', deletedAt: 'now', files: [{ kind: 'image', area: 'assets', rel: 'a.png' }] };
assert.equal(validate(manifest, trashManifestSchema).ok, true);
assert.equal(validate({ project: 'demo', subpath: 'a.png', files: [] }, trashManifestSchema).ok, true, 'a manifest of an older delete has no id, root or time');
for (const odd of [{ ...manifest, extra: 1 }, { ...manifest, root: 'elsewhere' }, { ...manifest, files: [{ kind: 'image', area: 'review', rel: 'a.png' }] }, { ...manifest, files: 'a.png' }]) {
  assert.equal(validate(odd, trashManifestSchema).ok, false, `${JSON.stringify(odd)} is refused`);
}
assert.equal(parseJson('{"diorama":"progress","done":3,"total":12,"sheet":"props/crate"}', progressLineSchema, 'line').ok, true);
for (const odd of ['{"diorama":"progress","done":"3","total":12}', '{"diorama":"progress","done":1.5,"total":2}', '{"diorama":"progress","done":1,"total":2,"extra":1}', '{"diorama":"progress"', '']) {
  assert.equal(parseJson(odd, progressLineSchema, 'line').ok, false, `${odd} is no progress line`);
}
assert.equal(validate({ meta: { mode: 'sheet' }, frames: {} }, atlasMetaReadSchema).ok && validate({}, atlasMetaReadSchema).ok, true);
for (const odd of [null, [], 'x', { meta: 5 }, { meta: [] }]) assert.equal(validate(odd, atlasMetaReadSchema).ok, false, `${JSON.stringify(odd)} is no atlas to list`);

console.log('✅ schema checks passed');
