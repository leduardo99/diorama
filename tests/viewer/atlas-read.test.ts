import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAtlasText } from '../../apps/viewer/src/lib/atlas-read';

console.log('🧪 Checking how the viewer reads an exported atlas...\n');

const SOURCE = 'characters/guard/slash.json';
const text = readFileSync('tests/runtime/fixtures/characters/guard/slash.json', 'utf8');

// 1. A good atlas reads, with its frames and data intact.
const atlas = readAtlasText(text, SOURCE);
assert.deepEqual(atlas, JSON.parse(text), 'the read hands back the atlas as written');
assert.ok(Object.keys(atlas.frames).length > 0, 'the frames survive the read');

// 2. Every committed atlas fixture reads (characters, effects, icons, scenes, interface: what the Details window shows).
function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? jsonFiles(join(dir, entry.name)) : entry.name.endsWith('.json') ? [join(dir, entry.name)] : []);
}
const fixtures = jsonFiles('tests/runtime/fixtures');
assert.ok(fixtures.length >= 30, `the fixtures cover every role: ${fixtures.length}`);
for (const file of fixtures) readAtlasText(readFileSync(file, 'utf8'), file);

/** The message a bad atlas throws, which the Details window shows. */
function refusal(bad: string): string {
  try {
    readAtlasText(bad, SOURCE);
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail('a malformed atlas must not read');
}

// 3. A malformed atlas is refused with the file, the field and a schema code, never handed to the player.
const missingMode = JSON.parse(text);
delete missingMode.meta.mode;
const message = refusal(JSON.stringify(missingMode));
assert.match(message, /^characters\/guard\/slash\.json: meta\.mode: .+ \[schema\.[a-z-]+\]$/m, message);

const badFrame = JSON.parse(text);
const firstFrame = Object.keys(badFrame.frames)[0]!;
badFrame.frames[firstFrame].frame = 'x';
assert.match(refusal(JSON.stringify(badFrame)), /\[schema\.[a-z-]+\]/);

// 4. Text that is not JSON is refused the same way, not as a raw SyntaxError.
assert.match(refusal('{"meta":'), /^characters\/guard\/slash\.json: .*\[[a-z]+\.[a-z-]+\]$/m);

// 5. The viewer reads JSON through a schema everywhere: `.json()` is left only where it reads the viewer's own API, whose
//    shapes come from apps/server/src/contract.ts. A file on disk (an atlas, a catalog) read with `.json()` is a regression.
const API_READERS = new Set(['apps/viewer/src/lib/api.ts', 'apps/viewer/src/lib/server-events.ts']);
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
}
const offenders = sources('apps/viewer/src').filter(file => !API_READERS.has(file) && /\.json\(\)/.test(readFileSync(file, 'utf8')));
assert.deepEqual(offenders, [], `read these through @diorama/schema instead of .json(): ${offenders.join(', ')}`);

console.log('✅ The viewer reads atlases through the schema.\n');
