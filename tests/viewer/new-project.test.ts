/**
 * The New project tab's look (D-28): the direction and size choices, the job body they make and the command line shown beside the
 * button. `newProjectBody` posts only what `new-project` reads, a 2.5D project is `volume`, and a pixel project carries its size and
 * palette but no kind of game. The sizes the tab describes are the preset files' own numbers.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { jobRequestSchema, parseStyleLock, validate } from '@diorama/schema';
import { DIRECTIONS, PIXEL_PRESETS, PRESET_MEASURES, base64Of, newProjectBody, newProjectLine, type NewProjectForm } from '../../apps/viewer/src/lib/new-project';
import { cliArgs } from '../../apps/server/src/cli-args';

console.log('🧪 Checking the look choices of the New project tab...\n');

assert.deepEqual([...DIRECTIONS], ['pixel', 'painted', 'volume'], 'the 2.5D choice is the direction volume');
assert.deepEqual([...PIXEL_PRESETS], ['pixel-16', 'pixel-32', 'pixel-48']);

const sha = 'b'.repeat(64);
const form: NewProjectForm = { name: 'game', style: false, genre: '', character: '80', direction: 'volume', preset: 'pixel-32', palette: '' };

// Test 2: the body for each direction.
assert.deepEqual(newProjectBody(form), { command: 'new-project', name: 'game', style: false, direction: 'volume' }, 'no kind of game yet: no genre and no height');
assert.deepEqual(newProjectBody({ ...form, genre: 'jrpg', character: '64', preset: 'pixel-16', palette: `${sha}.hex` }), { command: 'new-project', name: 'game', style: false, direction: 'volume', genre: 'jrpg', character: '64' }, 'a 2.5D project takes a kind of game and not a size or a palette');
assert.deepEqual(newProjectBody({ ...form, direction: 'painted', genre: 'tactics' }), { command: 'new-project', name: 'game', style: false, direction: 'painted', genre: 'tactics', character: '80' });
assert.deepEqual(newProjectBody({ ...form, direction: 'pixel', genre: 'jrpg', character: '64' }), { command: 'new-project', name: 'game', style: false, direction: 'pixel', preset: 'pixel-32' }, 'a pixel project has a size and never a kind of game');
assert.deepEqual(newProjectBody({ ...form, direction: 'pixel', preset: 'pixel-16', palette: `${sha}.gpl`, style: true }), { command: 'new-project', name: 'game', style: true, direction: 'pixel', preset: 'pixel-16', palette: `${sha}.gpl` });
assert.deepEqual(newProjectBody({ ...form, direction: 'pixel', preset: '', palette: '' }), { command: 'new-project', name: 'game', style: false, direction: 'pixel' }, 'an empty field is left out');

// What it posts is what the server takes, and the arguments it makes name the same look as the command line the tab shows.
for (const direction of DIRECTIONS) {
  for (const preset of PIXEL_PRESETS) {
    const shown: NewProjectForm = { ...form, direction, preset, genre: direction === 'pixel' ? '' : 'jrpg', palette: direction === 'pixel' ? `${sha}.png` : '' };
    const body = newProjectBody(shown);
    const read = validate(body, jobRequestSchema);
    assert.ok(read.ok, `the ${direction}/${preset} body fits the schema: ${read.ok ? '' : JSON.stringify(read.issues)}`);
    const args = cliArgs(body).join(' ');
    const line = newProjectLine(shown, 'swatches.png', '<project>');
    assert.ok(args.includes(`--direction ${direction}`) && line.includes(`--direction ${direction}`), `${direction}: both name the direction`);
    assert.equal(args.includes('--preset'), direction === 'pixel', `${direction}: only a pixel project has a size`);
    assert.equal(line.includes(`--preset ${preset}`), direction === 'pixel', `${direction}: the line shows the size of a pixel project alone`);
    assert.equal(line.includes('--genre jrpg'), direction !== 'pixel', `${direction}: and the kind of game of the others`);
    assert.equal(line.includes('--palette swatches.png'), direction === 'pixel', `${direction}: the line names the file the person chose`);
  }
}
assert.equal(newProjectLine({ ...form, direction: 'pixel', preset: 'pixel-16', palette: `${sha}.gpl` }, 'my colors.gpl', '<project>'), 'npm run new-project -- game --direction pixel --preset pixel-16 --palette my colors.gpl');
assert.equal(newProjectLine({ ...form, name: '', direction: 'volume', genre: 'jrpg', character: '64' }, '', '<project>'), 'npm run new-project -- <project> --direction volume --genre jrpg --character 64');
assert.ok(!validate({ ...newProjectBody(form), palette: 'colors.gpl' }, jobRequestSchema).ok, 'the schema refuses a palette that is a name a person typed');
assert.ok(!validate({ ...newProjectBody(form), direction: 'isometric' }, jobRequestSchema).ok, 'and a direction that is none of them');

// The sizes the tab describes are the preset files' numbers (templates/presets/pixel-*.json), and the outline is one line in all.
for (const id of PIXEL_PRESETS) {
  const parsed = parseStyleLock(readFileSync(resolve('templates', 'presets', `${id}.json`), 'utf8'), `${id}.json`);
  assert.ok(parsed.ok, `${id} reads`);
  if (!parsed.ok) continue;
  assert.equal(parsed.value.pixel?.size, PRESET_MEASURES[id].size, `${id}: the character's height in pixels`);
  assert.equal(parsed.value.pixel?.colors, PRESET_MEASURES[id].colors, `${id}: the most colors`);
  assert.equal(parsed.value.outline.mode, 'single', `${id}: the tab says the outline is a single line`);
}

// A file travels as base64 in slices: a big one does not overflow the argument limit.
const big = new Uint8Array(200_000).map((_, i) => i % 251);
assert.deepEqual(new Uint8Array(Buffer.from(base64Of(big), 'base64')), big, 'base64Of round-trips');
assert.equal(base64Of(new Uint8Array(0)), '');

console.log('✨ The New project tab asks for a look and posts what the command reads.\n');
