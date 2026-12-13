import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { badgeSource, run, writeAsset } from './helpers';

console.log('🧪 Checking inspect on character sheets (the loop, the grips) and contact (subsets, the zoom, --with)...\n');

const project = `zz-cli-contact-${Date.now()}`;
const projectDir = resolve('projects', project);

try {
  // What inspect and contact read: a quadruped with a walk and a bite clip, and the 32 x 32 badge (new-asset and the
  // export themselves are checked in cli-new-asset.test.ts and cli-export.test.ts).
  assert.equal(run(`npm run --silent new-project -- ${project}`).code, 0, 'new-project must create the project');
  assert.equal(run(`npm run --silent new-asset -- ${project} characters/pup/walk --engine rig --skeleton quadruped --frames 4 --directions 4`).code, 0, 'new-asset must scaffold the quadruped');
  assert.equal(run(`npm run --silent new-asset -- ${project} characters/pup/bite --engine rig --clip attack`).code, 0, 'new-asset must add the bite clip');
  const pupCharacter = resolve(projectDir, 'src', 'characters', 'pup', 'character.ts');
  const pupChar = readFileSync(pupCharacter, 'utf8');
  writeFileSync(pupCharacter, pupChar.replace(/import \{ ([^}]*) \} from '@diorama\/rig';/, "import { bite, $1 } from '@diorama/rig';").replace('  clips: {\n', '  clips: {\n    bite: bite(skeleton),\n'), 'utf8');
  writeAsset(projectDir, 'badge', badgeSource);
  assert.equal(run(`npm run --silent export -- ${project} badge`).code, 0, 'the badge must export');

  // 6b. A character sheet reports its loop in inspect, and contact takes a subset of rows and frames.
  const pup = run(`npm run --silent export -- ${project} characters/pup/walk --json`);
  assert.equal(pup.code, 0, `rig export failed: ${pup.stderr}`);
  const pupPng = `projects/${project}/assets/characters/pup/walk.png`;
  const pupInspect = run(`npm run --silent inspect -- ${pupPng}`);
  assert.ok(/motion: clean · loops \(gap 0\)/.test(pupInspect.stdout), `inspect must print the loop status: ${pupInspect.stdout}`);
  assert.ok(pupInspect.stdout.includes('character: pup · this sheet: walk (walk) · 2 clips') && pupInspect.stdout.includes('controls: idle none · move walk · attack: bite'), `inspect must summarize the character manifest: ${pupInspect.stdout}`);
  assert.ok(pupInspect.stdout.includes('no sheet for clip "bite"') && pupInspect.stdout.includes('no idle clip'), 'inspect must report clips without a sheet and manifest warnings');
  assert.equal(JSON.parse(run(`npm run --silent inspect -- ${pupPng} --json`).stdout).motion.loop, true, 'inspect --json must carry the loop flag');

  // The hint needs an atlas whose clip stands still, ends where it starts and has loop false.
  // Scratch files of the test live in review/ (the project's scratch place).
  const loopy = (data: object) => {
    writeFileSync(resolve(projectDir, 'review', 'temp', 'loopy.json'), JSON.stringify({ frames: {}, meta: { mode: 'strip', width: 32, height: 32, scale: 1, format: 'png', image: 'loopy.png', data } }), 'utf8');
    return run(`npm run --silent inspect -- projects/${project}/review/temp/loopy.png`);
  };
  mkdirSync(resolve(projectDir, 'review', 'temp'), { recursive: true });
  copyFileSync(resolve(projectDir, 'assets', 'badge.png'), resolve(projectDir, 'review', 'temp', 'loopy.png'));
  const cycle = loopy({ loop: false, groundSpeed: 0, clipKind: 'idle', motion: { loopGap: 0, warnings: [] } });
  assert.ok(cycle.stdout.includes('motion: clean · plays once') && cycle.stdout.includes('pass loop: true to defineClip'), `a closed clip with loop false must get the hint: ${cycle.stdout}`);
  const cycleJson = JSON.parse(run(`npm run --silent inspect -- projects/${project}/review/temp/loopy.png --json`).stdout).motion;
  assert.ok(cycleJson.loop === false && cycleJson.loopGap === 0 && String(cycleJson.hint).includes('pass loop: true to defineClip'), 'inspect --json must carry the loop flag, the gap and the hint');
  assert.ok(!loopy({ loop: false, groundSpeed: 0, clipKind: 'action', events: [{ frame: 4, name: 'hit' }], motion: { loopGap: 0, warnings: [] } }).stdout.includes('hint:'), 'an action (it has events) needs no loop hint');
  assert.ok(loopy({ loop: false, groundSpeed: 0, clipKind: 'action', events: [], motion: { loopGap: 0, warnings: [] } }).stdout.includes('hint:'), 'an engine atlas of a forgotten cycle (clipKind action, no events) gets the hint');
  assert.ok(!loopy({ loop: false, groundSpeed: 0, clipKind: 'idle', motion: { loopGap: 0.4, warnings: [] } }).stdout.includes('hint:'), 'an open clip needs no loop hint');
  assert.ok(loopy({ loop: true, motion: { loopGap: null, warnings: [] } }).stdout.includes('motion: clean · loops\n'), 'a null loopGap prints the loop without a gap');
  // A character holding items carries the grip checks: inspect prints each one's worst value and frame, then the problems.
  const measure = (worst: number, frame: string, failing = 0) => ({ worst, frame, hand: 'right', failing, of: 64 });
  const grips = {
    gripGap: measure(0, 'S_0'), openHandHolding: { ...measure(1, 'S_0', 64), hand: 'left' }, wristLimit: measure(1.4, 'E_3', 8), reachStretch: null, gripDrift: measure(0.02, 'N_1'), handleTooShort: measure(1.32, 'S_0'),
    errors: ['openHandHolding: the left hand holds "buckler" but is given no grip', 'wristLimit: the right wrist needs radial deviation 28° (limit 20°)'], warnings: [], notes: ['reachStretch: the left hand slid along its grip\'s range'],
  };
  const gripped = loopy({ loop: true, motion: { loopGap: 0, warnings: [] }, grips });
  assert.ok(gripped.stdout.includes('grips: 2 error(s), 1 note(s)'), `inspect must count the grip problems: ${gripped.stdout}`);
  assert.ok(gripped.stdout.includes('gap 0 (right, S_0) · open 1 (left, S_0) · wrist 1.4 (right, E_3) · reach - · drift 0.02 (right, N_1) · handle 1.32 (right, S_0)'), `inspect must print each grip check's worst value and frame: ${gripped.stdout}`);
  assert.ok(gripped.stdout.includes('✖ grips: openHandHolding: the left hand holds "buckler"') && gripped.stdout.includes('· grips: reachStretch: the left hand slid'), 'inspect must print the grip errors and notes');
  assert.deepEqual(JSON.parse(run(`npm run --silent inspect -- projects/${project}/review/temp/loopy.png --json`).stdout).grips, grips, 'inspect --json must carry the grip checks');
  assert.ok(!loopy({ loop: true, motion: { loopGap: 0, warnings: [] } }).stdout.includes('grips:'), 'a sheet without grip checks prints none');

  // Contact: 4 facings (S, W, N, E) x 4 frames of 224x192 cells. 2x by default, subsets in the name.
  const sheet = (args: string) => JSON.parse(run(`npm run --silent contact -- ${pupPng} ${args} --json`).stdout);
  const pngSize = (rel: string) => {
    const bytes = readFileSync(resolve(rel));
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  };
  const full = sheet('');
  assert.ok(full.file.startsWith(`projects/${project}/review/contact/characters/pup/walk-contact`), `contact writes into review/contact/ at the asset's path: ${full.file}`);
  assert.equal(full.zoom, 2, 'contact defaults to 2x while the sheet stays narrow');
  assert.equal(full.rows, 4);
  assert.deepEqual(pngSize(full.file), { width: 4 * 224 * 2 + 5 * 6, height: 4 * 192 * 2 + 5 * 6 }, 'full sheet at 2x');
  const part = sheet('--rows W,S --frames 0-1');
  assert.ok(part.file.endsWith('walk-contact-W-S-f0-1.png'), `subset must be in the file name: ${part.file}`);
  assert.deepEqual(part.subset, { rows: ['W', 'S'], frames: [0, 1] });
  assert.deepEqual(pngSize(part.file), { width: 2 * 224 * 2 + 3 * 6, height: 2 * 192 * 2 + 3 * 6 }, 'two rows x two frames at 2x');
  assert.ok(existsSync(resolve(full.file)) && existsSync(resolve(part.file)), 'a subset must not overwrite the full sheet');
  assert.ok(sheet('--rows w --frames 0,2 --gray').file.endsWith('walk-contact-W-f0_2-gray.png'), 'rows match any case, a frame list is encoded with "_", gray goes last');
  assert.equal(sheet('--rows N --zoom 1').zoom, 1, 'an explicit --zoom wins');
  assert.notEqual(run(`npm run --silent contact -- ${pupPng} --rows NE`).code, 0, 'contact must reject a direction the sheet lacks');
  assert.notEqual(run(`npm run --silent contact -- ${pupPng} --frames 9`).code, 0, 'contact must reject a frame the sheet lacks');
  assert.notEqual(run(`npm run --silent contact -- ${pupPng} --frames 3-1`).code, 0, 'contact must reject a backwards frame range');
  // A sheet that would pass ~4000px at 2x drops to 1x: 30 cells of 160px.
  writeAsset(projectDir, 'wide', `import { defineAsset } from '@diorama/core';
import { Polygon } from '@diorama/draw';

export default defineAsset({
  width: 160,
  height: 32,
  scale: 1,
  frames: 30,
  fps: 12,
  render({ ctx, frameIndex = 0 }) {
    Polygon.circle(8, { cx: 16 + frameIndex * 4, cy: 16 }).draw(ctx, { fill: '#2244ff' });
  },
});
`);
  const wideExport = run(`npm run --silent export -- ${project} wide`);
  assert.equal(wideExport.code, 0, `the wide strip must export: ${wideExport.stderr}`);
  const wide = JSON.parse(run(`npm run --silent contact -- projects/${project}/assets/wide.png --json`).stdout);
  assert.equal(wide.zoom, 1, 'a very wide strip falls back to 1x');
  assert.equal(pngSize(wide.file).width, 30 * 160 + 31 * 6);
  assert.equal(JSON.parse(run(`npm run --silent contact -- projects/${project}/assets/wide.png --frames 0-3 --json`).stdout).zoom, 2, 'a subset of the strip fits at 2x');
  assert.notEqual(run(`npm run --silent contact -- projects/${project}/assets/wide.png --rows W`).code, 0, '--rows needs a direction sheet: a strip has no directions');

  // Contact --with: the same rows and frames of a second sheet, as a band under the first behind a
  // 2px line, with the cells aligned. The rows of a PNG written by contact (no filter) are compared.
  const pixelRows = (rel: string): Buffer[] => {
    const bytes = readFileSync(resolve(rel));
    const idat: Buffer[] = [];
    for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
      if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT') idat.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
    }
    const raw = inflateSync(Buffer.concat(idat));
    const stride = pngSize(rel).width * 4 + 1;
    return Array.from({ length: pngSize(rel).height }, (_, y) => raw.subarray(y * stride + 1, (y + 1) * stride));
  };
  const rowsMatch = (whole: Buffer[], from: number, band: Buffer[]) => band.every((row, y) => whole[from + y].equals(row));
  const versus = (args: string, a: string, b: string) => JSON.parse(run(`npm run --silent contact -- ${a} --with ${b} ${args} --json`).stdout);
  writeFileSync(resolve(projectDir, 'review', 'temp', 'walk-before.json'), readFileSync(resolve(pupPng.replace(/\.png$/, '.json'))));
  copyFileSync(resolve(pupPng), resolve(projectDir, 'review', 'temp', 'walk-before.png'));
  const beforePng = `projects/${project}/review/temp/walk-before.png`;
  const onSelf = versus('--rows W,S --frames 0-1', pupPng, beforePng);
  assert.deepEqual({ width: onSelf.width, height: onSelf.height }, { width: part.width, height: 2 * part.height + 2 }, 'two bands of the same size and a 2px line between them');
  assert.ok(onSelf.file.endsWith('walk-vs-temp_walk-before-contact-W-S-f0-1.png') && onSelf.with === beforePng, `the second sheet is in the name: ${onSelf.file}`);
  assert.deepEqual(onSelf.bands.map((b: { rows: number }) => b.rows), [2, 2]);
  const solo = pixelRows(part.file);
  const stacked = pixelRows(onSelf.file);
  assert.ok(rowsMatch(stacked, 0, solo) && rowsMatch(stacked, part.height + 2, solo), 'each band is the plain sheet, cells at the same columns');
  const line = stacked[part.height];
  assert.ok(line.equals(stacked[part.height + 1]) && line.equals(Buffer.alloc(line.length, line.subarray(0, 4))) && !line.equals(stacked[part.height - 1]), 'a plain 2px line, not the gap color, separates the bands');

  // A second character: its own rows and frames come from its own sheet. Without --rows it follows the first sheet's directions
  // (4 here, the wolf has 8); the other way round it cannot, and says so.
  assert.equal(run(`npm run --silent new-asset -- ${project} characters/wolf/walk --engine rig --skeleton quadruped --frames 4`).code, 0);
  assert.equal(run(`npm run --silent export -- ${project} characters/wolf/walk`).code, 0);
  const wolfPng = `projects/${project}/assets/characters/wolf/walk.png`;
  const other = versus('--rows W,S --frames 0-1', pupPng, wolfPng);
  assert.ok(other.file.endsWith('walk-vs-wolf_walk-contact-W-S-f0-1.png'), `a sheet from another folder is named with it: ${other.file}`);
  const wolfSolo = JSON.parse(run(`npm run --silent contact -- ${wolfPng} --rows W,S --frames 0-1 --json`).stdout);
  assert.ok(rowsMatch(pixelRows(other.file), part.height + 2, pixelRows(wolfSolo.file)), 'the bottom band is the second sheet, same rows and frames');
  const followed = versus('', pupPng, wolfPng);
  assert.deepEqual(followed.bands.map((b: { rowOrder: string }) => b.rowOrder), ['S | W | N | E', 'S | W | N | E'], 'the second sheet follows the directions of the first');
  const reversed = run(`npm run --silent contact -- ${wolfPng} --with ${pupPng}`);
  assert.ok(reversed.code !== 0 && reversed.stderr.includes('has no direction "SW"') && reversed.stderr.includes('--rows'), `a sheet with fewer directions must name the way out: ${reversed.stderr}`);
  assert.equal(JSON.parse(run(`npm run --silent contact -- ${wolfPng} --with ${pupPng} --rows W --json`).stdout).rows, 2, '--rows lets the wolf sheet be compared with the pup');

  // Cells of different sizes cannot line up, unless --zoom says each band keeps its own: 224x192 against 32x32.
  const badgePng = `projects/${project}/assets/badge.png`;
  const mismatch = run(`npm run --silent contact -- ${pupPng} --with ${badgePng}`);
  assert.ok(mismatch.code !== 0 && mismatch.stderr.includes('cells differ in size') && mismatch.stderr.includes('--zoom'), `different cell sizes must fail with a clear message: ${mismatch.stderr}`);
  const mixed = versus('--zoom 1', pupPng, badgePng);
  assert.deepEqual({ width: mixed.width, height: mixed.height }, { width: 4 * 224 + 5 * 6, height: (4 * 192 + 5 * 6) + 2 + (32 + 2 * 6) }, 'with --zoom each band keeps its own cell size, left-aligned');
  assert.deepEqual(mixed.bands.map((b: { cell: object }) => b.cell), [{ width: 224, height: 192 }, { width: 32, height: 32 }]);
  assert.notEqual(run(`npm run --silent contact -- ${pupPng} --with=`).code, 0, '--with needs a file');
  assert.notEqual(run(`npm run --silent contact -- ${pupPng} --with projects/${project}/assets/none.png`).code, 0, '--with must reject a missing file');

  console.log('✔ inspect reports the loop, the character manifest and the grips, and contact takes subsets, picks its zoom and stacks a second sheet with --with.\n');
} finally {
  rmSync(projectDir, { recursive: true, force: true });
}
