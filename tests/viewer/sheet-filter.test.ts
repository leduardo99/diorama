import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { buildAssetCatalog } from '../../apps/server/src/catalog';
import { SERVER_POLICY, createWorkspace } from '../../apps/server/src/workspace';
import { stringsOf } from '../../apps/viewer/src/i18n/core';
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

// --- no component fixes the filter: the atlas decides (D-37) ------------------------------------------------------------------
const SRC = 'apps/viewer/src';
const sourcesOf = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sourcesOf(join(dir, entry.name)) : /\.(ts|tsx)$/.test(entry.name) ? [join(dir, entry.name)] : []));
/** The code of a file: its comments are free to name the class. */
const codeOf = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
{
  // Canvases that copy the engine's own frames at the scale they were drawn at (1:1), so smoothing changes nothing there: the
  // canvas is shown by CSS, which takes the project's filter. A canvas that draws an exported sheet takes its smoothing from the atlas.
  const ENGINE_FRAMES = new Set(['lib/scenery/render.ts', 'lib/scenery/overlay.ts', 'lib/outfit/render.ts']);
  const files = sourcesOf(SRC).filter((file) => !file.endsWith('routeTree.gen.ts'));
  const fixedClass: string[] = [];
  const fixedSmoothing: string[] = [];
  const withFilterClass: string[] = [];
  for (const file of files) {
    const rel = relative(SRC, file).split(sep).join('/');
    const code = codeOf(file);
    if (rel !== 'lib/sheet-filter.ts' && /\bpixelated\b/.test(code)) fixedClass.push(rel);
    if (!ENGINE_FRAMES.has(rel) && /imageSmoothingEnabled\s*=\s*(false|true)\b/.test(code)) fixedSmoothing.push(rel);
    if (rel.startsWith('components/') && /\bfilterClass\b/.test(code)) withFilterClass.push(rel);
  }
  assert.deepEqual(fixedClass, [], 'no component puts the `pixelated` class (or image-rendering) on a sheet itself: it comes from filterClass(atlas) in lib/sheet-filter.ts');
  assert.deepEqual(fixedSmoothing, [], 'no canvas sets imageSmoothingEnabled to a constant where it draws a sheet: it comes from smoothingOf(atlas)');
  assert.deepEqual(
    withFilterClass.sort(),
    [
      'components/asset-thumb.tsx', 'components/customize/direction-strip.tsx', 'components/customize/preview-panel.tsx', 'components/details/icon-details.tsx',
      'components/details/stage.tsx', 'components/details/ui-details.tsx', 'components/playground/scene.tsx', 'components/scenery/piece-thumb.tsx',
      'components/scenery/scene-canvas.tsx', 'components/trimmed-image.tsx',
    ],
    'every component that shows a sheet or a live render takes its filter from lib/sheet-filter.ts',
  );
  assert.match(readFileSync(join(SRC, 'styles/app.css'), 'utf8'), /@utility pixelated \{\s*image-rendering: pixelated;/, 'the utility filterClass returns is still there');
}

// --- the live render says it is not the export (D-29) -----------------------------------------------------------------------
{
  const en = stringsOf('en');
  const pt = stringsOf('pt-BR');
  for (const key of ['live.nonCanonical', 'live.nonCanonicalHint']) {
    assert.ok(en.has(key) && pt.has(key), `${key} is in both dictionaries`);
    assert.notEqual(en.get(key), pt.get(key), `${key} is translated`);
  }
  assert.match(en.get('live.nonCanonicalHint')!, /export/i, 'the hint says what is canonical: the export');
  assert.match(pt.get('live.nonCanonicalHint')!, /exports/i);
}

console.log('✅ Sheet filter checks passed');
