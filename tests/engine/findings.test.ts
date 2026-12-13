/**
 * What a check finds (CHK-01, D-24, D-06): every check reports the one located finding, a finding is raised only when a measure is
 * strictly past its threshold, positions are whole art pixels whatever the scale the sheet was written at, and a finding is
 * accepted only by a lock override that carries a reason. The core type and the schema fit each other both ways, here at compile time.
 */

import assert from 'node:assert/strict';
import type { Check, CheckCell, CheckInput, Finding } from '@diorama/core/checks';
import { binaryAlpha, colorBudget, integerGrid, paletteClosure, pixelDirection } from '@diorama/pixel';
import { findingsReportSchema, parseJson, findingSchema, type FindingData, validateFindingsReport } from '@diorama/schema';
import { formatFinding, matchOverrides } from '../../apps/cli/checks.js';

console.log('🧪 Checking the findings and the color budget check ...\n');

// The type of core and the schema of @diorama/schema are one shape: assignable both ways (a mismatch fails `tsc -p .`).
const coreToSchema = (finding: Finding): FindingData => finding;
const schemaToCore = (finding: FindingData): Finding => finding;
void coreToSchema;
void schemaToCore;

const finding: Finding = { rule: 'PX-02', tier: 'A1', sheet: 'props/crate', cell: 0, frame: 0, x: 3, y: 4, measured: 5, threshold: 4, hint: 'redraw it with fewer tokens' };

// Test 1a: a finding with every field validates; one without `rule`, with a fractional position or with an unknown field fails at its path.
{
  assert.equal(findingSchema.safeParse(finding).success, true, 'a located finding validates');
  assert.equal(findingSchema.safeParse({ ...finding, override: { reason: 'drawn by hand' } }).success, true, 'a deviation carries its reason');
  const missing: Record<string, unknown> = { ...finding };
  delete missing['rule'];
  const noRule = findingSchema.safeParse(missing);
  assert.equal(noRule.success, false);
  assert.deepEqual(noRule.error?.issues[0].path, ['rule'], 'the missing field is named');
  const half = findingSchema.safeParse({ ...finding, x: 1.5 });
  assert.equal(half.success, false, 'x is a whole number');
  assert.deepEqual(half.error?.issues[0].path, ['x']);
  for (const key of ['y', 'cell', 'frame'] as const) assert.equal(findingSchema.safeParse({ ...finding, [key]: 2.5 }).success, false, `${key} is a whole number`);
  assert.equal(findingSchema.safeParse({ ...finding, x: -1 }).success, false, 'a position is not negative');
  assert.equal(findingSchema.safeParse({ ...finding, rule: 'px-02' }).success, false, 'a rule id is uppercase');
  assert.equal(findingSchema.safeParse({ ...finding, extra: 1 }).success, false, 'an unknown field is refused');
  assert.equal(findingSchema.safeParse({ ...finding, override: { reason: '' } }).success, false, 'a deviation has a reason');
  assert.equal(findingSchema.safeParse({ ...finding, measured: Number.NaN }).success, false, 'a measure is a finite number');
}

// Test 1b: a report keeps open findings and deviations apart, and says which field is wrong when they are mixed.
{
  const deviation = { ...finding, override: { reason: 'drawn by hand' } };
  assert.equal(validateFindingsReport({ version: 1, project: 'p', findings: [finding], deviations: [deviation] }).ok, true);
  const mixed = validateFindingsReport({ version: 1, project: 'p', findings: [deviation], deviations: [finding] });
  assert.equal(mixed.ok, false);
  assert.deepEqual(mixed.ok ? [] : mixed.issues.map(issue => issue.path.join('.')), ['findings.0.override', 'deviations.0.override'], 'an open finding has no override and a deviation has one');
  assert.equal(parseJson('{"version":1,"project":"p","findings":[],"deviations":[]}', findingsReportSchema, 'report').ok, true, 'a report with nothing found is valid');
}

/** A sheet of `rows` of `width` palette indices, with the cells given (default: one cell for the whole image). */
function sheet(rows: number[][], options: { scale?: number; colors?: number; cellColors?: number; cells?: CheckCell[]; indices?: boolean } = {}): CheckInput {
  const height = rows.length;
  const width = rows[0].length;
  return {
    sheet: 'props/crate',
    width,
    height,
    scale: options.scale ?? 1,
    pixels: new Uint8Array(width * height * 4),
    indices: options.indices === false ? null : Uint8Array.from(rows.flat()),
    palette: null,
    cells: options.cells ?? [{ index: 0, frame: 0, x: 0, y: 0, width, height }],
    atlas: null,
    lock: { pixel: { colors: options.colors ?? 2, ...(options.cellColors !== undefined ? { cellColors: options.cellColors } : {}) } },
  };
}

// Test 1c, CHK-01 boundary: a cell over its budget by one is one finding with the count and the limit; at the budget it passes.
{
  const rows = [
    [0, 1, 1, 0],
    [0, 2, 3, 0],
  ];
  const over = colorBudget.run(sheet(rows, { colors: 2 }));
  assert.equal(over.length, 1, 'three colors against a budget of two is one finding');
  assert.deepEqual([over[0].rule, over[0].tier, over[0].measured, over[0].threshold], ['PX-02', 'A1', 3, 2]);
  assert.deepEqual([over[0].x, over[0].y, over[0].cell, over[0].frame], [2, 1, 0, 0], 'it points at the first pixel of the color past the budget, in reading order');
  assert.equal(findingSchema.safeParse(over[0]).success, true, 'what a check returns fits the schema');
  assert.deepEqual(colorBudget.run(sheet(rows, { colors: 3 })), [], 'a count equal to its threshold passes');
  assert.deepEqual(colorBudget.run(sheet(rows, { colors: 255 })), [], 'a budget above the count passes');
}

// Test 1d: clear pixels are no color; a cell with nothing drawn, a sheet without indices and a lock without a budget have nothing to count.
{
  assert.deepEqual(colorBudget.run(sheet([[0, 0], [0, 1]], { colors: 1 })), [], 'index 0 is clear and is not counted');
  assert.deepEqual(colorBudget.run(sheet([[0, 0], [0, 0]], { colors: 2 })), [], 'an empty cell passes');
  assert.deepEqual(colorBudget.run(sheet([[1, 2, 3]], { colors: 1, indices: false })), [], 'an RGBA sheet has no palette to count');
  assert.deepEqual(colorBudget.run({ ...sheet([[1, 2, 3]]), lock: {} }), [], 'a lock without a pixel block is left to the backend and the layout rules');
  assert.deepEqual(colorBudget.run({ ...sheet([[1, 2, 3]]), lock: null }), [], 'a project without a lock has no budget');
}

// Test 1c2 (option b): the per-cell budget is `pixel.cellColors`; without it the palette's `pixel.colors` is the budget.
{
  const rows = [
    [0, 1, 1, 0],
    [0, 2, 3, 0],
  ];
  assert.equal(colorBudget.run(sheet(rows, { colors: 32, cellColors: 2 })).length, 1, 'cellColors holds a cell to fewer colors than the palette keeps');
  assert.equal(colorBudget.run(sheet(rows, { colors: 32, cellColors: 2 }))[0].threshold, 2, 'the threshold is the per-cell budget');
  assert.match(colorBudget.run(sheet(rows, { colors: 32, cellColors: 2 }))[0].hint, /pixel\.cellColors/, 'the hint names the field that holds the cell');
  assert.deepEqual(colorBudget.run(sheet(rows, { colors: 2, cellColors: 3 })), [], 'cellColors above the palette size wins: it is the cell budget');
  assert.deepEqual(colorBudget.run(sheet(rows, { colors: 32 })), [], 'without cellColors the palette size is the budget');
  const fallback = colorBudget.run(sheet(rows, { colors: 2 }));
  assert.deepEqual([fallback.length, fallback[0].threshold], [1, 2], 'without cellColors a cell is held to pixel.colors');
  assert.match(fallback[0].hint, /pixel\.colors/, 'and the hint names it');
  assert.deepEqual(colorBudget.run({ ...sheet(rows), lock: { pixel: { cellColors: 'x', colors: 5 } } }), [], 'a cellColors that is not a number falls back to colors (the schema refuses it elsewhere)');
}

// Test 1e: each cell is counted alone, in cell numbers and art pixels; a sheet written at a scale reports the pixel of the art, not of the image.
{
  // Two cells of 2x2 image pixels at scale 2 (so 1x1 art pixels): the first uses two colors, the second three; the budget is two.
  const rows = [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 1, 2, 2, 3, 3, 0],
    [0, 1, 1, 2, 2, 3, 3, 0],
    [0, 0, 0, 0, 0, 0, 0, 0],
  ];
  const cells: CheckCell[] = [
    { index: 0, frame: 0, x: 1, y: 1, width: 4, height: 2 },
    { index: 1, frame: 1, x: 5, y: 1, width: 2, height: 2 },
  ];
  assert.deepEqual(colorBudget.run(sheet(rows, { colors: 2, scale: 2, cells })), [], 'two colors in each cell pass');
  const crowded = [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 1, 2, 2, 3, 3, 0],
    [0, 1, 1, 2, 2, 3, 3, 0],
    [0, 0, 0, 0, 0, 0, 0, 0],
  ];
  const oneCell: CheckCell[] = [{ index: 4, frame: 1, x: 1, y: 1, width: 6, height: 2 }];
  const found = colorBudget.run(sheet(crowded, { colors: 2, scale: 2, cells: oneCell }));
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].cell, found[0].frame, found[0].x, found[0].y], [4, 1, 2, 0], 'the cell and frame of the atlas, and the art pixel (4 image pixels in, at scale 2, is pixel 2)');
}

// Test 1f, CHK-01 precision: positions are whole numbers; a measure is printed to 4 decimals in text and whole in JSON.
{
  const fine: Finding = { ...finding, measured: 0.123456789, threshold: 0.1 };
  assert.match(formatFinding(fine), /measured 0\.1235, threshold 0\.1\./, 'text rounds to 4 decimals');
  assert.match(JSON.stringify(fine), /"measured":0\.123456789/, 'JSON keeps the whole value');
  assert.match(formatFinding({ ...finding, measured: 7, threshold: 4 }), /measured 7, threshold 4\./, 'a whole number has no decimals');
  assert.equal(findingSchema.safeParse(fine).success, true, 'a measure may be a fraction');
  assert.match(formatFinding(finding), /props\/crate cell 0 \(frame 0\) at 3,4/, 'the line says where');
}

// Test 2, D-06: only an override of `rule:<ID>`, for this sheet and with a reason, accepts a finding; every other override accepts nothing.
{
  const lockWith = (...overrides: Array<Record<string, unknown>>) => ({ overrides });
  const reason = 'the crate is a hand-colored cover';
  const accepted = matchOverrides([finding], lockWith({ target: 'props/crate', field: 'rule:PX-02', value: true, reason }));
  assert.equal(accepted.open.length, 0, 'an override with a reason accepts the finding');
  assert.deepEqual(accepted.deviations[0].override, { reason }, 'it is listed as a deviation with the reason');
  assert.equal(finding.override, undefined, 'the finding itself is not changed');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/*', field: 'rule:PX-02', value: true, reason })).deviations.length, 1, 'a glob names the sheet');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/crate', field: 'rule:PX-02', value: true, reason: '   ' })).open.length, 1, 'a blank reason accepts nothing: there is no deviation without a reason');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/crate', field: 'outline', value: false, reason })).open.length, 1, 'an override of the outline changes the drawing and exempts no rule');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/barrel', field: 'rule:PX-02', value: true, reason })).open.length, 1, 'an override for another sheet accepts nothing');
  assert.equal(matchOverrides([finding], lockWith({ target: 'props/crate', field: 'rule:PX-03', value: true, reason })).open.length, 1, 'an override for another rule accepts nothing');
  assert.equal(matchOverrides([finding], null).open.length, 1, 'no lock, no override');
  assert.equal(matchOverrides([finding], { overrides: 'x' }).open.length, 1, 'a lock whose overrides are not a list is left to the schema');
}

/** An RGBA image of `rows` of [r, g, b, a] pixels (all rows the same width), the way a PNG made elsewhere decodes. */
function image(rows: number[][][], options: { scale?: number; cells?: CheckCell[] } = {}): CheckInput {
  const height = rows.length;
  const width = rows[0].length;
  return {
    sheet: 'outside.png',
    width,
    height,
    scale: options.scale ?? 1,
    pixels: Uint8Array.from(rows.flat(2)),
    indices: null,
    palette: null,
    cells: options.cells ?? [{ index: 0, frame: 0, x: 0, y: 0, width, height }],
    atlas: null,
    lock: { pixel: { colors: 32, exportScale: options.scale ?? 1 } },
  };
}

const CLEAR: [number, number, number, number] = [0, 0, 0, 0];
const INK: [number, number, number, number] = [13, 15, 21, 255];

// Test 1 (PX-03): any alpha but 0 and 255 is a finding at its pixel, with that alpha; clear and opaque pixels pass.
{
  const soft = binaryAlpha.run(image([[CLEAR, INK, INK], [INK, [13, 15, 21, 128], CLEAR]]));
  assert.equal(soft.length, 1, 'one cell with a soft pixel is one finding');
  assert.deepEqual([soft[0].rule, soft[0].tier, soft[0].x, soft[0].y, soft[0].measured, soft[0].threshold], ['PX-03', 'A1', 1, 1, 128, '0 or 255'], 'at its pixel, with its alpha');
  assert.equal(findingSchema.safeParse(soft[0]).success, true, 'what the check returns fits the schema');
  assert.match(soft[0].hint, /1 pixel of this cell is partly transparent/);
  assert.deepEqual(binaryAlpha.run(image([[CLEAR, INK], [INK, CLEAR]])), [], 'clear and opaque pixels only: nothing found');
  for (const alpha of [1, 127, 254]) assert.equal(binaryAlpha.run(image([[[1, 2, 3, alpha]]])).length, 1, `alpha ${alpha} is partly transparent`);
  assert.deepEqual(binaryAlpha.run(image([[[1, 2, 3, 0]]])), [], 'alpha 0 passes');
  assert.deepEqual(binaryAlpha.run(image([[[1, 2, 3, 255]]])), [], 'alpha 255 passes');
  const many = binaryAlpha.run(image([[[1, 2, 3, 9], [1, 2, 3, 10]]]));
  assert.deepEqual([many.length, many[0].x, many[0].measured], [1, 0, 9], 'a cell with several soft pixels is one finding, at the first in reading order');
  assert.match(many[0].hint, /2 pixels of this cell are partly transparent/, 'and the hint counts them');
}

// Test 1b (PX-03): each cell is judged alone, in art pixels of the atlas's cells at any scale; a cell past the image is read only where it lies in it.
{
  const rows = [[INK, INK, [1, 2, 3, 100], [1, 2, 3, 100]], [INK, INK, INK, INK]];
  const cells: CheckCell[] = [{ index: 0, frame: 0, x: 0, y: 0, width: 2, height: 2 }, { index: 1, frame: 1, x: 2, y: 0, width: 2, height: 2 }];
  const two = binaryAlpha.run(image(rows, { scale: 2, cells }));
  assert.deepEqual(two.map(found => [found.cell, found.frame, found.x, found.y]), [[1, 1, 0, 0]], 'only the second cell has a soft pixel, and the position is of the art, not of the image');
  assert.deepEqual(binaryAlpha.run(image(rows, { cells: [{ index: 0, frame: 0, x: 0, y: 0, width: 2, height: 2 }] })), [], 'a pixel outside every cell is not judged');
  assert.deepEqual(binaryAlpha.run(image(rows, { cells: [{ index: 0, frame: 0, x: 3, y: 1, width: 40, height: 40 }] })), [], 'a cell that runs past the image is read only inside it');
  assert.deepEqual(binaryAlpha.run({ ...image(rows), pixels: new Uint8Array(3) }), [], 'bytes that are not an RGBA image have no alpha to read');
}

/** An opaque or clear RGBA image of `rows` of token letters: `.` is clear, `a`, `b` and `c` are three palette colors, `x` is a color that is not in the palette. */
function painted(rows: string[], options: { scale?: number; cells?: CheckCell[]; width?: number } = {}): CheckInput {
  const colors: Record<string, number[]> = { '.': [0, 0, 0, 0], a: [13, 15, 21, 255], b: [207, 100, 70, 255], c: [230, 218, 142, 255], x: [207, 100, 71, 255] };
  return { ...image(rows.map(row => [...row].map(letter => colors[letter])), options), lock: { palette: { tokens: { 'ink.0': '#0d0f15', 'red.2': '#cf6446', 'amber.3': '#e6da8e' } }, pixel: { colors: 32, exportScale: options.scale ?? 1 } } };
}

// Test 3a (PX-01): a color that is not exactly a token is a finding at its pixel, with the nearest token named; tokens, clear and soft pixels are not.
{
  const near = paletteClosure.run(painted(['.ab', 'cxa']));
  assert.equal(near.length, 1, 'a color one step off a token is off the palette');
  assert.deepEqual([near[0].rule, near[0].tier, near[0].x, near[0].y, near[0].measured, near[0].threshold], ['PX-01', 'A1', 1, 1, 1, 0], 'at its pixel, with how many in the cell');
  assert.match(near[0].hint, /nearest token "red\.2" #cf6446/, 'the nearest token is named, by distance in OKLab, whatever the other tokens');
  assert.match(near[0].hint, /#cf6447/, 'and the color found');
  assert.equal(findingSchema.safeParse(near[0]).success, true, 'what the check returns fits the schema');
  assert.deepEqual(paletteClosure.run(painted(['.ab', 'cab'])), [], 'only tokens and clear pixels: nothing found');
  const unseen = painted(['..']);
  unseen.pixels.set([1, 2, 3, 0, 9, 9, 9, 128]);
  assert.deepEqual(paletteClosure.run(unseen), [], 'a clear pixel has no color and a soft one is PX-03\'s');
  const several = paletteClosure.run(painted(['xxa', 'x.a']));
  assert.deepEqual([several.length, several[0].measured, several[0].x, several[0].y], [1, 3, 0, 0], 'one finding per cell, at the first pixel, counting the cell\'s pixels');
  assert.deepEqual(paletteClosure.run({ ...painted(['x']), lock: null }), [], 'no lock, no palette to hold a sheet to');
  assert.deepEqual(paletteClosure.run({ ...painted(['x']), lock: { palette: { tokens: {} } } }), [], 'a lock with no token has nothing to compare with');
  const cells: CheckCell[] = [{ index: 0, frame: 0, x: 0, y: 0, width: 2, height: 1 }, { index: 3, frame: 1, x: 2, y: 0, width: 2, height: 1 }];
  assert.deepEqual(paletteClosure.run(painted(['abax', 'abab'], { cells })).map(found => [found.cell, found.frame, found.x, found.y]), [[3, 1, 1, 0]], 'each cell is judged alone, in its own coordinates');
  assert.equal(paletteClosure.run(painted(['aa..', 'aaax'], { scale: 2, cells: [{ index: 0, frame: 0, x: 0, y: 0, width: 4, height: 2 }] }))[0]?.x, 1, 'a position is in art pixels at any scale');
}

// Test 3b (PX-04): a scale that is not whole, an image or a cell off the grid, and a block that is not one color are findings; a clean sheet passes at any scale.
{
  const block = (rows: string[], scale: number) => rows.flatMap(row => Array.from({ length: scale }, () => [...row].flatMap(letter => Array.from({ length: scale }, () => letter)).join('')));
  const clean = block(['.ab', 'cab'], 2);
  assert.deepEqual(integerGrid.run(painted(clean, { scale: 2 })), [], 'every art pixel one 2x2 block: nothing found');
  assert.deepEqual(integerGrid.run(painted(['.ab', 'cab'])), [], 'at scale 1 every block is one pixel');
  const mixed = [...clean];
  mixed[0] = `${mixed[0].slice(0, 3)}c${mixed[0].slice(4)}`;
  const found = integerGrid.run(painted(mixed, { scale: 2 }));
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].rule, found[0].tier, found[0].x, found[0].y, found[0].measured, found[0].threshold], ['PX-04', 'A1', 1, 0, 1, 0], 'the first block that is not one color, in art pixels, with how many');
  assert.equal(findingSchema.safeParse(found[0]).success, true, 'what the check returns fits the schema');
  const fractional = integerGrid.run(painted(['abab', 'abab'], { scale: 1.5 }));
  assert.deepEqual([fractional.length, fractional[0].measured, fractional[0].threshold], [1, 1.5, 'a whole number'], 'a fractional scale is one finding, whatever the cells');
  assert.equal(integerGrid.run(painted(['abab', 'abab'], { scale: 0.5 })).length, 1, 'a scale under 1 is not a whole number of pixels');
  const odd = integerGrid.run(painted(['aba', 'aba'], { scale: 2 }));
  assert.deepEqual([odd.length, odd[0].measured, odd[0].threshold], [1, '3x2', 'multiples of 2'], 'an image that is not a multiple of its scale is one finding on its first cell');
  const cells: CheckCell[] = [{ index: 0, frame: 0, x: 0, y: 0, width: 4, height: 2 }, { index: 1, frame: 1, x: 5, y: 0, width: 2, height: 2 }, { index: 2, frame: 2, x: 6, y: 0, width: 2, height: 3 }];
  const offGrid = integerGrid.run(painted(block(['abab'], 2), { scale: 2, cells }));
  assert.deepEqual(offGrid.map(found => [found.cell, found.measured, found.threshold]), [[1, 5, 'a multiple of 2'], [2, 3, 'a multiple of 2']], 'a cell whose position or size is off the grid is a finding of its own; the cell on the grid passes');
  const clear = painted(block(['..'], 2), { scale: 2 });
  clear.pixels[4] = 9;
  assert.deepEqual(integerGrid.run(clear), [], 'clear pixels are one color whatever bytes they hold');
  assert.deepEqual(integerGrid.run({ ...painted(clean, { scale: 2 }), cells: [] }), [], 'no cell, nothing to judge');
  assert.deepEqual(integerGrid.run({ ...painted(clean, { scale: 2 }), pixels: new Uint8Array(3) }), [], 'bytes that are not an RGBA image are not read');
  const two = integerGrid.run(painted(block(['ab'], 2), { scale: 2, cells: [{ index: 0, frame: 0, x: 0, y: 0, width: 2, height: 2 }, { index: 1, frame: 1, x: 2, y: 0, width: 2, height: 2 }] }));
  assert.deepEqual(two, [], 'two clean cells pass');
}

// The pixel direction registers the checks it names, and each cites the rule that names it.
{
  const checks: Check[] = pixelDirection.checks;
  assert.deepEqual(checks.map(check => check.id), ['palette-closure', 'color-budget', 'binary-alpha', 'integer-grid', 'orphans', 'doubles', 'protrusions', 'outline-thickness', 'outline-light', 'ramp-order', 'near-duplicates', 'tile-wrap', 'tile-coverage', 'tile-edges', 'loop-closure', 'transition-ends', 'jitter']);
  assert.deepEqual(checks.map(check => check.rules), [['PX-01'], ['PX-02'], ['PX-03'], ['PX-04'], ['PX-05'], ['PX-06'], ['PX-10'], ['OL-01'], ['OL-02'], ['CL-02'], ['CL-04'], ['TL-01'], ['TL-03'], ['TL-04'], ['AN-01'], ['AN-02'], ['AN-03']]);
  assert.deepEqual(checks.map(check => check.scope), ['sheet', 'sheet', 'sheet', 'sheet', 'sheet', 'sheet', 'sheet', 'sheet', 'sheet', 'lock', 'lock', 'sheet', 'sheet', 'sheet', 'sheet', 'sheet', 'sheet'], 'the two color rules judge the lock, once per project; the rest judge each sheet');
}

console.log('✨ findings tests passed.\n');
