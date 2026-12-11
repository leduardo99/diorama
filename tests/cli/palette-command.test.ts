/**
 * `npm run palette -- import <file> [--project <name> --write] [--json]` and `new-project --palette` (D-05, D-35): the proposal read
 * from a `.hex`, `.gpl` or PNG file, what `--write` does to a project's lock and when it refuses, and a palette handed to a new pixel
 * project. Run alone with `npx tsx tests/cli/palette-command.test.ts`.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hexToOklab } from '@diorama/core';
import { paletteImportSchema, parseStyleLock } from '@diorama/schema';
import { encodePng } from '../../apps/cli/png.js';

console.log('🧪 Checking the palette command ...\n');

const stem = `zz-pal-${process.pid}`;
const names = ['pixel', 'new', 'stored', 'volume', 'bad'].map((part) => `${stem}-${part}`);
const scratch = mkdtempSync(join(tmpdir(), 'diorama-palette-'));

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

function cli(args: string[]): Result {
  const run = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('apps', 'cli', 'cli.ts'), ...args], {
    cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined },
  });
  return { code: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

const dirOf = (name: string) => resolve('projects', name);
const lockText = (name: string) => readFileSync(resolve(dirOf(name), 'style.lock.json'), 'utf8');
const lockOf = (name: string) => {
  const parsed = parseStyleLock(lockText(name), 'style.lock.json');
  assert.ok(parsed.ok, `${name}: the lock must read:\n${parsed.ok ? '' : parsed.lines.join('\n')}`);
  return parsed.value;
};

const COLORS = ['101018', '3a3a4a', '8a8a9a', 'f0f0f8', '5a1a1a', 'a03030', 'e06060', '1a2a5a', '3050a0', '6090e0'];
const hex = join(scratch, 'my-colors.hex');
writeFileSync(hex, `${COLORS.join('\n')}\n`);
const gpl = join(scratch, 'my-colors.gpl');
writeFileSync(gpl, `GIMP Palette\nName: mine\n#\n${COLORS.map((c) => `${parseInt(c.slice(0, 2), 16)} ${parseInt(c.slice(2, 4), 16)} ${parseInt(c.slice(4, 6), 16)}  c${c}`).join('\n')}\n`);
const swatches = join(scratch, 'my-colors.png');
writeFileSync(swatches, encodePng(COLORS.length, 1, Buffer.concat(COLORS.map((c) => Buffer.from([parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16), 255])))));

try {
  // The proposal, from each kind of file, as text and as data; the three files hold the same colors.
  const text = cli(['palette', 'import', hex]);
  assert.equal(text.code, 0, text.stderr);
  assert.ok(text.stdout.includes('10 colors in 3 ramps') && text.stdout.includes('neutral.0 #101018'), text.stdout);
  assert.ok(text.stdout.includes('Nothing was written'), 'the text says it wrote nothing');
  const reports = [hex, gpl, swatches].map((file) => {
    const json = cli(['palette', 'import', file, '--json']);
    assert.equal(json.code, 0, `${file}: ${json.stderr}`);
    const report = paletteImportSchema.parse(JSON.parse(json.stdout));
    assert.deepEqual([...report.ramps.flatMap((ramp) => ramp.tokens)].sort(), COLORS.map((c) => `#${c}`).sort(), 'no color added or dropped');
    return report;
  });
  assert.deepEqual(reports[1], reports[0], '.gpl and .hex give the same proposal');
  assert.deepEqual(reports[2], reports[0], 'a PNG of swatches gives the same proposal');

  // Refusals of the command's own line.
  const noFile = cli(['palette', 'import']);
  assert.notEqual(noFile.code, 0);
  assert.ok(noFile.stderr.includes('palette file'), noFile.stderr);
  const writeAlone = cli(['palette', 'import', hex, '--write']);
  assert.ok(writeAlone.code !== 0 && writeAlone.stderr.includes('--project'), writeAlone.stderr);
  const projectAlone = cli(['palette', 'import', hex, '--project', names[0]]);
  assert.ok(projectAlone.code !== 0 && projectAlone.stderr.includes('--write'), projectAlone.stderr);
  const wrongKind = join(scratch, 'colors.txt');
  writeFileSync(wrongKind, 'ff0000\n');
  const kind = cli(['palette', 'import', wrongKind]);
  assert.ok(kind.code !== 0 && kind.stderr.includes('.hex, .gpl or PNG'), kind.stderr);
  const broken = join(scratch, 'broken.hex');
  writeFileSync(broken, 'ff0000\nnope\n');
  const line = cli(['palette', 'import', broken]);
  assert.ok(line.code !== 0 && line.stderr.includes('line 2'), line.stderr);
  const unknownOption = cli(['palette', 'import', hex, '--wirte']);
  assert.ok(unknownOption.code !== 0 && unknownOption.stderr.includes('--write'), 'a misspelt option is refused with its suggestion');

  // --write puts the proposal in a pixel project's lock and records where it came from.
  assert.equal(cli(['new-project', names[0], '--direction', 'pixel', '--preset', 'pixel-16']).code, 0);
  const before = lockOf(names[0]);
  const wrote = cli(['palette', 'import', hex, '--project', names[0], '--write']);
  assert.equal(wrote.code, 0, `--write failed:\n${wrote.stdout}${wrote.stderr}`);
  const after = lockOf(names[0]);
  assert.deepEqual(Object.values(after.palette.tokens).sort(), COLORS.map((c) => `#${c}`).sort(), 'the lock holds the imported colors, and only them');
  assert.ok(Object.keys(after.palette.tokens).every((token) => /^(neutral|hue\d{3}[a-z]?)\.\d+$/.test(token)), 'tokens are <ramp>.<step>');
  assert.equal(after.palette.source?.licence, 'user-supplied');
  assert.equal(after.palette.source?.name, 'my-colors');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(after.palette.source?.accessed ?? ''), 'the date it was read');
  assert.ok(!JSON.stringify(after.palette.source).includes(scratch), 'the folder of the file is not recorded');
  assert.equal(after.pixel?.colors, 10, 'the pixel block keeps as many colors as the palette has');
  assert.equal(after.pixel?.size, before.pixel?.size, 'the rest of the lock is untouched');
  assert.equal(after.direction, 'pixel');
  const outline = after.outline.token as string;
  assert.ok(outline in after.palette.tokens, 'the outline names a token of the new palette');
  assert.equal(after.palette.tokens[outline], '#101018', 'the outline took the darkest color');
  assert.ok(wrote.stdout.includes(`The outline is now ${outline} #101018`), wrote.stdout);
  assert.equal(cli(['check', names[0]]).code, 0, 'the project still passes check');

  // new-project --palette: the import, or a stored public palette.
  const made = cli(['new-project', names[1], '--direction', 'pixel', '--palette', hex]);
  assert.equal(made.code, 0, made.stdout + made.stderr);
  assert.deepEqual([lockOf(names[1]).palette.tokens, lockOf(names[1]).palette.ramps], [after.palette.tokens, after.palette.ramps], 'the new project starts from the same palette');
  assert.equal(lockOf(names[1]).palette.source?.licence, 'user-supplied');
  assert.equal(lockOf(names[1]).pixel?.size, 32, 'the default preset keeps its size');
  assert.ok(made.stdout.includes('10 colors in 3 ramps'), made.stdout);
  assert.equal(cli(['check', names[1]]).code, 0);
  const stored = cli(['new-project', names[2], '--direction', 'pixel', '--preset', 'pixel-16', '--palette', 'pico-8']);
  assert.equal(stored.code, 0, stored.stdout + stored.stderr);
  const pico = lockOf(names[2]);
  assert.equal(pico.palette.source?.licence, 'CC0-1.0');
  assert.equal(Object.keys(pico.palette.tokens).length, 16);
  assert.equal(pico.palette.tokens['neutral.0'], '#000000');
  assert.equal(pico.outline.token, 'neutral.0');
  assert.equal(cli(['check', names[2]]).code, 0);

  // new-project --palette refusals write nothing.
  const noDirection = cli(['new-project', names[4], '--palette', hex]);
  assert.ok(noDirection.code !== 0 && noDirection.stderr.includes('--direction pixel'), noDirection.stderr);
  const nothing = cli(['new-project', names[4], '--direction', 'pixel', '--palette', 'no-such-palette']);
  assert.ok(nothing.code !== 0 && nothing.stderr.includes('pico-8'), `an unknown palette lists the stored ones:\n${nothing.stderr}`);
  const badFile = cli(['new-project', names[4], '--direction', 'pixel', '--palette', broken]);
  assert.ok(badFile.code !== 0 && badFile.stderr.includes('line 2'), badFile.stderr);
  assert.ok(!cli(['list']).stdout.includes(names[4]), 'a refused new-project writes nothing');

  // --write refuses when code of the project still reads a token the palette would remove, and changes nothing.
  assert.equal(cli(['new-project', names[3], '--direction', 'volume']).code, 0);
  const lockBefore = lockText(names[3]);
  const blocked = cli(['palette', 'import', hex, '--project', names[3], '--write']);
  assert.notEqual(blocked.code, 0, '--write on a project whose theme reads its tokens is refused');
  assert.ok(blocked.stderr.includes('still reads') && blocked.stderr.includes('src/theme.ts'), `the message names the file:\n${blocked.stderr}`);
  assert.ok(/\b(clothLit|skinLit|ink|stone)\b/.test(blocked.stderr), `and a token:\n${blocked.stderr}`);
  assert.equal(lockText(names[3]), lockBefore, 'the lock is as it was');
  assert.ok(hexToOklab('#101018').L < hexToOklab('#3a3a4a').L, 'sanity: the fixture is dark to light');
} finally {
  for (const name of names) rmSync(dirOf(name), { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
}

console.log('✨ The palette command tests passed.\n');
