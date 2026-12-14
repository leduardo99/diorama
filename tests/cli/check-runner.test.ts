/**
 * The check runner (CHK-01, CHK-02, D-06, ARCH-04) on its own: `judgeSheet`, `judgeImageFile` and the lock's deviations
 * (`matchOverrides`, with `rule:<ID>` overrides and `targetMatches`). It runs with an art direction made in this test, that has one
 * stub check, so the runner stays tested whatever directions the registry holds: a direction brings its checks, the runner only
 * hands them a sheet and sorts what they find.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCK_SHEET, type Check, type Finding } from '@diorama/core/checks';
import type { ArtDirection } from '@diorama/core/direction';
import { ImageCheckError, MAX_IMAGE_PIXELS, judgeImageFile, judgeSheet, matchOverrides } from '../../apps/cli/checks.js';
import { encodePng } from '../../apps/cli/png.js';
import { SheetError } from '../../apps/cli/render/backend.js';
import type { RenderedSheet } from '../../apps/cli/render/render-sheet.js';
import { targetMatches } from '../../apps/cli/targets.js';
import { transparentPng } from './helpers.js';

console.log('🧪 Checking the check runner with a direction of its own ...\n');

/** A sheet check that raises one finding per cell, so the runner's handling of cells, sheets and overrides shows. */
const sheetCheck: Check = {
  id: 'stub-sheet',
  rules: ['ZZ-01'],
  tier: 'A1',
  scope: 'sheet',
  run: (input) => input.cells.map((cell): Finding => ({ rule: 'ZZ-01', tier: 'A1', sheet: input.sheet, cell: cell.index, frame: cell.frame, x: 0, y: 0, measured: input.width, threshold: 0, hint: 'draw less' })),
};
/** A lock check: the runner never gives it a sheet. */
const lockCheck: Check = {
  id: 'stub-lock',
  rules: ['ZZ-02'],
  tier: 'A1',
  scope: 'lock',
  run: () => [{ rule: 'ZZ-02', tier: 'A1', sheet: LOCK_SHEET, cell: 0, frame: 0, x: 0, y: 0, measured: 1, threshold: 0, hint: 'fix the lock' }],
};
const direction: ArtDirection = { id: 'volume', backend: 'chromium', checks: [sheetCheck, lockCheck], ruleTags: [], presets: [], trim: true };
const bare: ArtDirection = { ...direction, checks: [] };

const rendered = (overrides: Partial<RenderedSheet> = {}): RenderedSheet => ({
  pages: [encodePng(4, 2, Buffer.alloc(4 * 2 * 4))],
  format: 'png',
  atlas: null,
  reads: {},
  pagesOwned: false,
  label: '4x2',
  backendMs: 0,
  ...overrides,
});

// Test 1: judgeSheet runs the direction's sheet checks on a drawn sheet, and nothing else.
{
  const found = judgeSheet(direction, 'props/crate', rendered(), null);
  assert.deepEqual(found.map((finding) => [finding.rule, finding.sheet, finding.cell, finding.measured]), [['ZZ-01', 'props/crate', 0, 4]], 'one finding from the sheet check, on the one cell of an image with no atlas');
  assert.deepEqual(judgeSheet(bare, 'props/crate', rendered(), null), [], 'a direction with no checks judges nothing');
  assert.deepEqual(judgeSheet(direction, 'props/crate', rendered({ format: 'jpeg' }), null), [], 'a jpeg sheet is not judged');
  assert.throws(() => judgeSheet(direction, 'props/crate', rendered({ pages: [new Uint8Array([1, 2, 3])] }), null), SheetError, 'an image that is not a PNG is a SheetError on the sheet, never a crash');
}

// Test 2: matchOverrides sorts findings into open ones and deviations, by `rule:<ID>` and a target that names the sheet.
{
  const finding = (rule: string, sheet: string): Finding => ({ rule, tier: 'A1', sheet, cell: 0, frame: 0, x: 0, y: 0, measured: 1, threshold: 0, hint: 'h' });
  const findings = [finding('ZZ-01', 'props/crate'), finding('ZZ-01', 'tiles/floor'), finding('ZZ-02', LOCK_SHEET)];
  const split = (overrides: unknown[]) => matchOverrides(findings, { overrides });
  const key = (list: Finding[]) => list.map((entry) => `${entry.rule} ${entry.sheet}`);

  const none = split([]);
  assert.deepEqual(key(none.open), ['ZZ-01 props/crate', 'ZZ-01 tiles/floor', 'ZZ-02 style.lock.json'], 'no override: everything is open');
  assert.deepEqual(none.deviations, []);

  const matching = split([{ target: 'props/*', field: 'rule:ZZ-01', reason: '  a crate is meant to be flat  ' }]);
  assert.deepEqual(key(matching.deviations), ['ZZ-01 props/crate'], 'an override whose glob matches the sheet moves it to the deviations');
  assert.deepEqual(matching.deviations[0].override, { reason: 'a crate is meant to be flat' }, 'with its reason, trimmed');
  assert.deepEqual(key(matching.open), ['ZZ-01 tiles/floor', 'ZZ-02 style.lock.json'], 'the sheets it does not name stay open');

  assert.deepEqual(key(split([{ target: 'sprites/*', field: 'rule:ZZ-01', reason: 'because' }]).deviations), [], 'an override whose glob matches no sheet leaves the finding open');
  assert.deepEqual(key(split([{ target: 'props/crate', field: 'rule:ZZ-01', reason: '   ' }]).deviations), [], 'an override with a blank reason is ignored');
  assert.deepEqual(key(split([{ target: 'props/crate', field: 'rule:ZZ-01' }]).deviations), [], 'an override with no reason is ignored');
  assert.deepEqual(key(split([{ target: 'props/crate', field: 'outline', reason: 'because' }]).deviations), [], 'an override of another field exempts no rule');
  assert.deepEqual(key(split([{ target: 'props/crate', field: 'rule:ZZ-02', reason: 'because' }]).deviations), [], 'an override names the rule of the finding, not another');
  assert.deepEqual(key(split([{ target: LOCK_SHEET, field: 'rule:ZZ-02', reason: 'the lock is as it is on purpose' }]).deviations), ['ZZ-02 style.lock.json'], 'a finding about the lock is targeted by the sheet name of the lock');
  assert.deepEqual(key(split([null, 'x', { target: 1, field: 'rule:ZZ-01', reason: 'r' }]).deviations), [], 'entries that are not overrides are skipped');
  for (const lock of [null, undefined, 'lock', { overrides: 'none' }, {}]) assert.deepEqual(key(matchOverrides(findings, lock).open).length, 3, 'a lock with no usable overrides leaves everything open');
}

// Test 3: the target glob.
{
  assert.ok(targetMatches('props/*', 'props/crate'), '`*` is one segment');
  assert.ok(!targetMatches('props/*', 'props/a/b'), '`*` stops at a slash');
  assert.ok(targetMatches('props/**', 'props/a/b'), '`**` goes through slashes');
  assert.ok(targetMatches('**', 'props/crate') && targetMatches('**', 'tiles/floor'), '`**` alone names every sheet');
  assert.ok(targetMatches('props/cr?te', 'props/crate'), '`?` is one character');
  assert.ok(!targetMatches('props/cr?te', 'props/crte'), '`?` is exactly one');
  assert.ok(targetMatches('props/crate', 'props/crate') && !targetMatches('props/crate', 'props/crates'), 'a name with no wildcard is the whole name');
  assert.ok(!targetMatches('props/a.b', 'props/aXb'), 'a dot is a dot, not any character');
  assert.ok(targetMatches('props/(a)+[b]', 'props/(a)+[b]'), 'regular expression characters are plain characters');
}

// Test 4: check --image, the function behind it: refusals with a message, and a judged image.
{
  const scratch = mkdtempSync(join(tmpdir(), 'diorama-check-runner-'));
  try {
    const refuses = (file: string, atlas?: string) => assert.throws(() => judgeImageFile(direction, file, atlas, null), ImageCheckError, `${file}${atlas ? ` with ${atlas}` : ''} is refused`);
    const good = join(scratch, 'good.png');
    writeFileSync(good, transparentPng(4, 4));

    refuses(join(scratch, 'missing.png'));
    assert.throws(() => judgeImageFile(direction, join(scratch, 'missing.png'), undefined, null), /no such file/, 'a missing file says so');
    refuses(scratch);
    writeFileSync(join(scratch, 'text.png'), 'not a png at all, just text that is long enough to have a header');
    refuses(join(scratch, 'text.png'));
    const huge = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 0xff, 0xff, 0, 0, 0xff, 0xff, 8, 6, 0, 0, 0])]);
    assert.ok(65535 * 65535 > MAX_IMAGE_PIXELS);
    writeFileSync(join(scratch, 'huge.png'), huge);
    assert.throws(() => judgeImageFile(direction, join(scratch, 'huge.png'), undefined, null), /not read/, 'a small file that declares 65535x65535 pixels is refused before it is inflated');
    writeFileSync(join(scratch, 'cut.png'), huge.subarray(0, 20));
    refuses(join(scratch, 'cut.png'));
    writeFileSync(join(scratch, 'atlas.json'), '{ "meta": 1 }');
    refuses(good, join(scratch, 'atlas.json'));
    refuses(good, join(scratch, 'absent.json'));

    // An image that can be read is judged as a sheet named by its file, against the lock it is given.
    const judged = judgeImageFile(direction, good, undefined, null);
    assert.equal(judged.sheet, 'good.png', 'the sheet is the image\'s file name');
    assert.deepEqual(judged.findings.map((finding) => [finding.rule, finding.sheet, finding.measured]), [['ZZ-01', 'good.png', 4]], 'the direction\'s sheet checks ran on it, and not its lock checks');
    const accepted = judgeImageFile(direction, good, undefined, { overrides: [{ target: 'good.png', field: 'rule:ZZ-01', reason: 'made elsewhere' }] });
    assert.deepEqual([accepted.findings.length, accepted.deviations.map((finding) => finding.override?.reason)], [0, ['made elsewhere']], 'a lock override accepts the finding with its reason');
    assert.deepEqual(judgeImageFile(bare, good, undefined, null).findings, [], 'a direction with no checks finds nothing');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

console.log('✅ check runner checks passed\n');
