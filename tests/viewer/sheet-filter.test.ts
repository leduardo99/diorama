import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildAssetCatalog } from '../../apps/server/src/catalog';
import { SERVER_POLICY, createWorkspace } from '../../apps/server/src/workspace';
import { filterClass, integerZoom, projectDisplay, smoothingOf } from '../../apps/viewer/src/lib/sheet-filter';

console.log('🧪 Checking how the viewer filters a sheet when it shows it (the atlas decides: nearest for pixel art, smooth for the rest)...\n');

// --- filterClass and smoothingOf: only `nearest` is hard-edged ------------------------------------------------------------
assert.equal(filterClass({ filter: 'nearest' }), 'pixelated', 'a pixel sheet is shown with hard edges');
assert.equal(filterClass({}), '', 'a sheet that says nothing is smooth');
assert.equal(filterClass({ filter: 'linear' }), '', 'linear is smooth');
assert.equal(filterClass(null), '', 'no atlas, no hard edges');
assert.equal(filterClass(undefined), '');
assert.equal(filterClass({ filter: 'NEAREST' as never }), '', 'only the exact word `nearest` counts');
assert.equal(filterClass({ filter: '"><script>' as never }), '', 'an unexpected value reaches the DOM as nothing (T-02-58)');
assert.equal(smoothingOf({ filter: 'nearest' }), false, 'a canvas drawing a pixel sheet does not smooth');
assert.equal(smoothingOf({ filter: 'linear' }), true);
assert.equal(smoothingOf(null), true);

// --- integerZoom: whole numbers, never below 1, from the sheet's own scale downward ----------------------------------------
{
  const zoom = integerZoom({ displayScale: 3 }, 100, 16);
  assert.ok(Number.isInteger(zoom) && zoom >= 1 && zoom * 16 <= 100, 'whole, at least 1, and it fits the space');
  assert.equal(zoom, 3, 'the scale the sheet is meant to be shown at, when it fits');
  assert.equal(integerZoom({ displayScale: 8 }, 100, 16), 6, 'steps down to the largest whole zoom that fits');
  assert.equal(integerZoom({ displayScale: 3 }, 10, 16), 1, 'never below 1, even when it does not fit');
  assert.equal(integerZoom({}, 100, 16), 6, 'with no displayScale, the largest whole zoom that fits');
  assert.equal(integerZoom({ displayScale: 2.5 as never }, 100, 16), 2, 'a fraction is cut to a whole number');
  assert.equal(integerZoom({ displayScale: 0 as never }, 100, 16), 1, 'zero or less is 1');
  assert.equal(integerZoom({ displayScale: Number.NaN }, 100, 16), 6, 'NaN is no scale');
  assert.equal(integerZoom({ displayScale: 3 }, 100, 0), 3, 'an empty size does not divide by zero');
  assert.equal(integerZoom({ displayScale: 3 }, Number.NaN, 16), 1, 'no room is zoom 1');
}

// --- projectDisplay: a live render has no sheet, so it takes the look of the project's exports -----------------------------
{
  const sheet = (filter: 'nearest' | 'linear' | null, displayScale: number | null = null) => ({ atlasInfo: { filter, displayScale } });
  assert.deepEqual(projectDisplay([]), { filter: null, displayScale: null }, 'a project with no exports is shown smooth');
  assert.deepEqual(projectDisplay([{ atlasInfo: null }, sheet(null)]), { filter: null, displayScale: null });
  assert.deepEqual(projectDisplay([sheet(null), sheet('nearest', 4), sheet('nearest', 2)]), { filter: 'nearest', displayScale: 4 }, 'the first pixel sheet speaks for the project');
}

// --- the catalog carries what the atlas says --------------------------------------------------------------------------------
const root = mkdtempSync(join(tmpdir(), 'diorama-sheet-filter-'));
const put = (rel: string, content: string) => {
  const file = join(root, 'projects/demo/assets', rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
};
try {
  const sheets: Record<string, object> = {
    'pixel/hero': { filter: 'nearest', displayScale: 3, padding: 1 },
    'painted/hero': {},
    'painted/linear': { filter: 'linear' },
    'odd/value': { filter: 'sharp', displayScale: 2.5 },
    'odd/zero': { filter: 'nearest', displayScale: 0 },
    'odd/text': { filter: 7, displayScale: '3' },
  };
  for (const [name, extra] of Object.entries(sheets)) {
    put(`${name}.png`, 'x');
    put(`${name}.json`, JSON.stringify({ meta: { mode: 'strip', frameCount: 1, ...extra } }));
  }
  put('plain.png', 'x');

  const ws = createWorkspace(root, SERVER_POLICY);
  const catalog = await buildAssetCatalog(ws);
  const info = (subpath: string) => catalog.find((asset) => asset.subpath === subpath)?.atlasInfo;

  assert.equal(info('pixel/hero.png')?.filter, 'nearest', 'a pixel sheet carries its filter');
  assert.equal(info('pixel/hero.png')?.displayScale, 3, 'and its display scale');
  assert.equal(info('painted/hero.png')?.filter, null, 'a painted sheet carries no filter');
  assert.equal(info('painted/hero.png')?.displayScale, null);
  assert.equal(info('painted/linear.png')?.filter, 'linear');
  assert.equal(info('odd/value.png')?.filter, null, 'a filter that is neither word is dropped (T-02-58)');
  assert.equal(info('odd/value.png')?.displayScale, null, 'a fraction is no display scale');
  assert.equal(info('odd/zero.png')?.displayScale, null, 'zero is no display scale');
  assert.equal(info('odd/text.png')?.filter, null, 'a filter that is not text is dropped');
  assert.equal(info('odd/text.png')?.displayScale, null, 'a display scale that is not a number is dropped');
  assert.equal(info('plain.png') ?? null, null, 'no atlas, no filter');
  assert.equal(filterClass(info('pixel/hero.png')), 'pixelated');
  assert.equal(filterClass(info('painted/hero.png')), '');
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('✅ Sheet filter checks passed');
