/**
 * The pixel backend end to end (PIX-01, PIX-03, D-39, D-40, T-02-21..23): a pixel project exports through the same `npm run export`
 * with no browser, as an indexed PNG whose frames sit inside their padding, with an atlas that says `nearest`; an edit to the project's
 * code is always seen; a sheet that cannot be drawn is a reported failure; and a pixel sheet is cached like any other, by the whole lock.
 */

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseAtlas } from '@diorama/schema';
import { decodePng } from '../../apps/cli/png.js';
import { SheetError, type RenderRequest } from '../../apps/cli/render/backend.js';
import { pixelBackend } from '../../apps/cli/render/backends/pixel.js';
import { renderSheet } from '../../apps/cli/render/render-sheet.js';

console.log('🧪 Checking the pixel backend ...\n');

const ROOT = resolve('.');
const created: string[] = [];
let copies = 0;

/** A new pixel project under projects/ with the fixture's lock and one sheet's code, removed when the test ends. */
function project(sheets: Record<string, string>, src: Record<string, string> = {}): { name: string; dir: string; rel: string } {
  const name = `zz-pixel-${process.pid}-${copies++}`;
  const dir = resolve('projects', name);
  created.push(dir);
  mkdirSync(resolve('projects'), { recursive: true });
  mkdirSync(join(dir, 'sheets', 'props'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  cpSync(resolve('tests/fixtures/pixel/style.lock.json'), join(dir, 'style.lock.json'));
  for (const [file, text] of Object.entries(sheets)) writeFileSync(join(dir, 'sheets', file), text);
  for (const [file, text] of Object.entries(src)) writeFileSync(join(dir, 'src', file), text);
  return { name, dir, rel: `projects/${name}` };
}

const request = (sheet: string, scale?: number): RenderRequest => ({ project: 'zz', sheet, options: { mockup: false, trim: false, noJson: false, ...(scale !== undefined ? { scale } : {}) } } as RenderRequest);

/** Draws a sheet through the pixel backend and the pipeline, in this process. */
async function draw(p: { rel: string; name: string }, sheet: string, scale?: number) {
  const backend = pixelBackend({ rootDir: ROOT });
  const session = await backend.open({ dir: p.rel, name: p.name });
  try {
    return await renderSheet(session, request(sheet, scale));
  } finally {
    await session.close();
    await backend.close();
  }
}

/** Runs the real export command. */
function exportOf(p: { rel: string }, env: Record<string, string> = {}, extra: string[] = []) {
  const run = spawnSync('npm', ['run', '--silent', 'export', '--', p.rel, '--json', ...extra], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined, ...env }, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024,
  });
  const out = run.stdout.slice(Math.max(0, run.stdout.indexOf('{\n  "project"')));
  return { status: run.status, text: `${run.stdout}${run.stderr}`, report: out.startsWith('{') ? JSON.parse(out) : undefined };
}

const SHEET = `export { sheet as default } from '../../src/sheet';\n`;
const header = `import { definePixelAsset } from '@diorama/pixel';\nimport lock from '../style.lock.json' with { type: 'json' };\n`;

try {
  // Test 6: three frames by four directions, every cell filled with the token its place names; at scale 1 and at scale 2 each frame the atlas
  // points at is exactly its own color, and the padding around every cell is clear.
  {
    const p = project({ 'props/grid.ts': `export { grid as default } from '../../src/grid';\n` }, {
      'grid.ts': `${header}
const TOKENS = ['red.1', 'green.1', 'blue.1', 'amber.1', 'violet.1', 'skin.1', 'accent.1', 'neutral.2', 'red.2', 'green.2', 'blue.2', 'amber.2'] as const;
export const grid = definePixelAsset({
  lock, width: 4, height: 3, frames: 3, directions: 4, fps: 8, pivot: { x: 2, y: 2 },
  render({ rect, frame, direction }) { rect(0, 0, 4, 3, TOKENS[direction * 3 + frame]); },
});
`,
    });
    for (const scale of [1, 2]) {
      const sheet = await draw(p, 'props/grid.ts', scale === 1 ? undefined : scale);
      const atlas = sheet.atlas!;
      assert.ok(atlas, 'a pixel sheet always has an atlas');
      assert.equal(parseAtlas(JSON.stringify(atlas), 'grid.json').ok, true, 'and it fits the strict schema');
      assert.equal(atlas.meta.padding, scale, `padding is 1 art pixel, ${scale} px of the image at scale ${scale}`);
      assert.equal(atlas.meta.filter, 'nearest');
      assert.equal(atlas.meta.displayScale, 3);
      assert.equal(atlas.meta.width, 3 * (4 + 2) * scale, 'the sheet is three cells across, each with its padding');
      assert.equal(atlas.meta.height, 4 * (3 + 2) * scale);
      assert.equal(atlas.meta.frameWidth, 4 * scale);
      assert.deepEqual(atlas.meta.directions, ['S', 'W', 'N', 'E']);
      assert.equal(atlas.meta.fps, 8);
      assert.deepEqual(atlas.meta.pivot, { x: 2 * scale, y: 2 * scale, logical: { x: 2, y: 2 } });

      const png = decodePng(Buffer.from(sheet.pages[0]));
      assert.equal(png.width, atlas.meta.width as number);
      assert.equal(png.height, atlas.meta.height as number);
      const colorAt = (x: number, y: number) => [...png.pixels.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4)].join(',');
      const covered = new Set<string>();
      const names = Object.keys(atlas.frames);
      assert.equal(names.length, 12, 'twelve cells');
      const colors = new Set<string>();
      for (const name of names) {
        const f = atlas.frames[name] as { x: number; y: number; width: number; height: number };
        const first = colorAt(f.x, f.y);
        assert.notEqual(first.split(',')[3], '0', `${name} starts on a drawn pixel`);
        colors.add(first);
        for (let y = f.y; y < f.y + f.height; y++) {
          for (let x = f.x; x < f.x + f.width; x++) {
            assert.equal(colorAt(x, y), first, `${name} is one color across its whole frame at (${x}, ${y}), scale ${scale}`);
            covered.add(`${x},${y}`);
          }
        }
      }
      assert.equal(colors.size, 12, 'every cell kept its own color');
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          if (!covered.has(`${x},${y}`)) assert.equal(colorAt(x, y), '0,0,0,0', `(${x}, ${y}) is padding and clear, scale ${scale}`);
        }
      }
      assert.equal(sheet.pages.length, 1);
      assert.equal(png.indices !== undefined, true, 'the file is an indexed PNG');
      assert.equal(sheet.format, 'png');
    }
  }

  // Test 7: Pitfall 6: an edit to src/ between two renders in one process is always seen; and the colors the sheet uses keep the lock's order,
  // so a token added at the front of the lock (and used by nothing) changes no byte of the image.
  {
    const p = project({ 'props/dot.ts': `export { dot as default } from '../../src/dot';\n` }, {
      'dot.ts': `${header}export const dot = definePixelAsset({ lock, width: 2, height: 2, pivot: { x: 0, y: 1 }, render({ rect }) { rect(0, 0, 2, 2, 'red.1'); } });\n`,
    });
    const first = await draw(p, 'props/dot.ts');
    writeFileSync(join(p.dir, 'src', 'dot.ts'), `${header}export const dot = definePixelAsset({ lock, width: 2, height: 2, pivot: { x: 0, y: 1 }, render({ rect }) { rect(0, 0, 2, 2, 'green.1'); } });\n`);
    const second = await draw(p, 'props/dot.ts');
    assert.ok(!Buffer.from(first.pages[0]).equals(Buffer.from(second.pages[0])), 'an edit of src/ is seen by the next render in the same process');

    const lockFile = join(p.dir, 'style.lock.json');
    const original = JSON.parse(readFileSync(lockFile, 'utf8'));
    const withExtra = { ...original, palette: { ...original.palette, tokens: { 'extra.unused': '#123456', ...original.palette.tokens } } };
    writeFileSync(lockFile, JSON.stringify(withExtra, null, 2));
    const third = await draw(p, 'props/dot.ts');
    assert.ok(Buffer.from(second.pages[0]).equals(Buffer.from(third.pages[0])), 'an unused token added at the front of the lock moves no index: the image is the same bytes');
  }

  // Test 8: what cannot be drawn is a SheetError that says why, never a half-written file.
  {
    const refuse = async (sheet: string, p: { rel: string; name: string }, pattern: RegExp, scale?: number, format?: 'jpeg') => {
      const backend = pixelBackend({ rootDir: ROOT });
      const session = await backend.open({ dir: p.rel, name: p.name });
      try {
        await assert.rejects(
          renderSheet(session, { ...request(sheet, scale), options: { ...request(sheet, scale).options, ...(format ? { format } : {}) } }),
          (err: Error) => err instanceof SheetError && pattern.test(err.message),
          `${sheet}: ${pattern}`,
        );
      } finally {
        await session.close();
      }
    };
    const p = project({ 'props/float.ts': `export { f as default } from '../../src/float';\n`, 'props/plain.ts': `export default { not: 'a pixel asset' };\n`, 'props/loop.ts': `export { hang as default } from '../../src/hang';\n` }, {
      'float.ts': `${header}export const f = definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 3 }, render({ rect }) { rect(0.5, 0, 2, 2, 'red.1'); } });\n`,
      'hang.ts': `${header}export const hang = definePixelAsset({ lock, width: 4, height: 4, pivot: { x: 0, y: 3 }, render({ rect }) { rect(0, 0, 2, 2, 'no.such.token' as never); } });\n`,
    });
    await refuse('props/float.ts', p, /props\/float\.ts: pixel: rect: x must be a whole number, got 0\.5/);
    await refuse('props/loop.ts', p, /no token "no\.such\.token"/);
    await refuse('props/plain.ts', p, /not a pixel asset/);
    // T-02-22: an index the palette does not have, written straight into the buffer, is an error and not a clear pixel.
    writeFileSync(join(p.dir, 'src', 'raw.ts'), `${header}export const raw = definePixelAsset({ lock, width: 2, height: 2, pivot: { x: 0, y: 1 }, render({ buffer }) { buffer.set(0, 0, 200); } });\n`);
    writeFileSync(join(p.dir, 'sheets', 'props', 'raw.ts'), `export { raw as default } from '../../src/raw';\n`);
    await refuse('props/raw.ts', p, /drew palette index 200 straight into the buffer, past the 32 tokens/);
    // T-02-23: a sheet that never ends is ended by the timeout, and the sheet is the one reported.
    writeFileSync(join(p.dir, 'src', 'spin.ts'), `${header}export const spin = definePixelAsset({ lock, width: 1, height: 1, pivot: { x: 0, y: 0 }, render() { for (;;) { /* never returns */ } } });\n`);
    writeFileSync(join(p.dir, 'sheets', 'props', 'spin.ts'), `export { spin as default } from '../../src/spin';\n`);
    {
      const backend = pixelBackend({ rootDir: ROOT, timeoutMs: 2000 });
      const session = await backend.open({ dir: p.rel, name: p.name });
      const started = Date.now();
      await assert.rejects(renderSheet(session, request('props/spin.ts')), (err: Error) => err instanceof SheetError && /props\/spin\.ts: drawing the sheet timed out after 2 s/.test(err.message));
      assert.ok(Date.now() - started < 15_000, 'and it came back in a bounded time');
      await session.close();
    }
    await refuse('props/missing.ts', p, /props\/missing\.ts/);
    await refuse('../../../../package.json', p, /a sheet is a file under/);
    await refuse('props/float.ts', p, /whole-number scale/, 1.5);
    await refuse('props/float.ts', p, /a pixel sheet is a PNG/, undefined, 'jpeg');
    const broken = project({ 'props/dot.ts': `export { dot as default } from '../../src/dot';\n` }, { 'dot.ts': `${header}export const dot = definePixelAsset({ lock, width: 1, height: 1, pivot: { x: 0, y: 0 }, render() {} });\n` });
    writeFileSync(join(broken.dir, 'style.lock.json'), '{"version":1,"direction":"pixel"}');
    await refuse('props/dot.ts', broken, /style lock does not fit its schema/);
  }

  // Test 3: the export command, with no browser installed (an empty folder where Playwright looks for one), writes an indexed PNG and a nearest atlas;
  // a second export is served from the cache; an edit of one token of the lock draws the sheet again (the whole lock is its read-set until plan 02-08).
  {
    const p = project({ 'props/crate.ts': readFileSync('tests/fixtures/pixel/sheets/props/crate.ts', 'utf8') }, { 'crate.ts': readFileSync('tests/fixtures/pixel/src/crate.ts', 'utf8') });
    const noBrowsers = mkdtempSync(join(tmpdir(), 'diorama-no-browsers-'));
    created.push(noBrowsers);
    const env = { PLAYWRIGHT_BROWSERS_PATH: noBrowsers };
    const first = exportOf(p, env);
    assert.equal(first.status, 0, `the export needs no browser:\n${first.text}`);
    assert.deepEqual(first.report.cache, { hits: 0, misses: 1 });
    const png = readFileSync(join(p.dir, 'assets', 'props', 'crate.png'));
    assert.equal(png[25], 3, 'color type 3');
    const chunks: string[] = [];
    for (let offset = 8; offset < png.length; offset += 12 + png.readUInt32BE(offset)) chunks.push(png.toString('ascii', offset + 4, offset + 8));
    assert.deepEqual(chunks, ['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
    const atlas = JSON.parse(readFileSync(join(p.dir, 'assets', 'props', 'crate.json'), 'utf8'));
    assert.equal(atlas.meta.filter, 'nearest');
    assert.equal(atlas.meta.padding, 1);
    assert.equal(atlas.meta.displayScale, 3);
    assert.match(atlas.meta.lockHash, /^[0-9a-f]{64}$/);

    const again = exportOf(p, env);
    assert.deepEqual(again.report.cache, { hits: 1, misses: 0 }, 'an unchanged pixel project is served from the cache');
    assert.ok(readFileSync(join(p.dir, 'assets', 'props', 'crate.png')).equals(png), 'with the same bytes');

    const lockFile = join(p.dir, 'style.lock.json');
    writeFileSync(lockFile, readFileSync(lockFile, 'utf8').replace('"amber.1": "#c07b08"', '"amber.1": "#c07b09"'));
    const edited = exportOf(p, env);
    assert.deepEqual(edited.report.cache, { hits: 0, misses: 1 }, 'a token of the lock changed: the sheet is drawn again');
    assert.notEqual(JSON.parse(readFileSync(join(p.dir, 'assets', 'props', 'crate.json'), 'utf8')).meta.lockHash, atlas.meta.lockHash, 'and its atlas says so');

    // --trim does not apply and says so once; --grid cannot pack pixel sheets and says why.
    const trimmed = exportOf(p, env, ['--trim', '--no-cache']);
    assert.equal(trimmed.status, 0);
    assert.match(trimmed.text, /--trim does not apply to a pixel project/);
    const grid = exportOf(p, env, ['props/', '--grid']);
    assert.notEqual(grid.status, 0, '--grid does not pack a pixel sheet');
    assert.match(grid.text, /cannot draw group sheets/);

    // `check` reads the project as it does any other (a pixel project has no src/theme.ts).
    const check = spawnSync('npm', ['run', '--silent', 'check', '--', p.rel, '--strict'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' }, shell: process.platform === 'win32' });
    assert.equal(check.status, 0, `check passes:\n${check.stdout}${check.stderr}`);
  }
  // Test 8 (D-06, D-10): an asset that switches the outline pass off draws only when the lock records an override for it, with a reason.
  {
    const p = project({ 'props/hand.ts': `export { hand as default } from '../../src/hand';\n` }, {
      'hand.ts': `${header}export const hand = definePixelAsset({ lock, width: 4, height: 4, outline: false, pivot: { x: 0, y: 3 }, render({ rect, rectOutline }) { rect(0, 0, 4, 4, 'amber.1'); rectOutline(0, 0, 4, 4, 'neutral.0'); } });\n`,
    });
    const lockFile = join(p.dir, 'style.lock.json');
    const original = JSON.parse(readFileSync(lockFile, 'utf8'));
    const withOverrides = (overrides: unknown[]) => writeFileSync(lockFile, JSON.stringify({ ...original, overrides }, null, 2));
    const failure = async (): Promise<string> => {
      try {
        await draw(p, 'props/hand.ts');
      } catch (error) {
        assert.ok(error instanceof SheetError, 'a refusal is a SheetError, reported like any failed sheet');
        return error.message;
      }
      return assert.fail('the sheet drew without an override');
    };
    const record = (target: string, field: string, reason: string) => ({ target, field, value: false, reason });

    assert.match(await failure(), /switched the outline pass off \(outline: false\).*an override with a reason \(D-06\).*"target": "props\/hand"/, 'no override: the sheet fails and the message says how to record one');
    withOverrides([record('props/crate', 'outline', 'the crate draws its own')]);
    assert.match(await failure(), /override with a reason/, 'an override for another asset does not cover it');
    withOverrides([record('props/hand', 'palette', 'wrong field')]);
    assert.match(await failure(), /override with a reason/, 'nor does one for another field');
    withOverrides([record('props/hand', 'outline', '   ')]);
    assert.match(await failure(), /override with a reason/, 'a reason of spaces is no reason');

    withOverrides([record('props/hand', 'outline', 'a hand-inked rim')]);
    const exact = await draw(p, 'props/hand.ts');
    assert.equal(exact.pages.length, 1, 'with an override for its id the sheet draws');
    const exactReads = exact.reads.overrides;
    assert.ok(exactReads, 'the sheet read the overrides of the lock');
    withOverrides([record('props/*', 'outline', 'every prop is hand-inked')]);
    const globbed = await draw(p, 'props/hand.ts');
    assert.equal(globbed.pages.length, 1, 'a glob that matches its id covers it');
    assert.notEqual(globbed.reads.overrides, exactReads, 'the overrides are part of what the sheet read: editing them is a changed read, so its cache entry and its atlas move');
    withOverrides([record('**', 'outline', 'the whole project draws by hand')]);
    assert.equal((await draw(p, 'props/hand.ts')).pages.length, 1, 'a ** glob covers it too');
    withOverrides([record('tiles/*', 'outline', 'tiles only')]);
    assert.match(await failure(), /override with a reason/, '* does not cross a slash and does not match another folder');

    // The sheet that does not switch the pass off reads no overrides: editing them leaves its atlas as it was.
    const plain = project({ 'props/dot.ts': `export { dot as default } from '../../src/dot';\n` }, {
      'dot.ts': `${header}export const dot = definePixelAsset({ lock, width: 2, height: 2, pivot: { x: 0, y: 1 }, render({ rect }) { rect(0, 0, 2, 2, 'red.1'); } });\n`,
    });
    const before = await draw(plain, 'props/dot.ts');
    assert.equal(before.reads.overrides, undefined, 'a sheet that keeps the pass reads no overrides');
    writeFileSync(join(plain.dir, 'style.lock.json'), JSON.stringify({ ...original, overrides: [record('x', 'outline', 'unrelated')] }, null, 2));
    assert.deepEqual((await draw(plain, 'props/dot.ts')).reads, before.reads, 'so editing them changes nothing it read');
  }
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
}
assert.ok(created.every((dir) => !existsSync(dir)), 'the projects the test made are gone');

console.log('✨ pixel backend tests passed.\n');
