/**
 * Tile sets as a player reads them (PIX-01, D-12, T-02-34): a blob set exported by the pixel backend lists all 256 raw masks in its atlas, each
 * with the frame of its reduced mask, so a game looks a tile up by the mask of its neighbours with no reduction code of its own, and the contract
 * did not change. The tile table is read through the runtime's own reader (`readSheet`) and nothing else: the runtime has no function for tiles.
 * The sheets are drawn in this process from the pixel fixture, because `assets/` of the fixtures is not versioned.
 */

import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readSheet } from '@diorama/runtime';
import { BLOB_MASKS, reduceBlob, wangMasks } from '@diorama/pixel';
import { parseAtlas } from '@diorama/schema';
import { renderSheet } from '../../apps/cli/render/render-sheet.js';
import { pixelBackend } from '../../apps/cli/render/backends/pixel.js';
import type { RenderRequest } from '../../apps/cli/render/backend.js';

console.log('🧪 Checking tile sets as the runtime reads them ...\n');

const ROOT = resolve(import.meta.dirname, '..', '..');

/** Draws a sheet of the pixel fixture through the pixel backend, as the export does, and returns its atlas. */
async function atlasOf(sheet: string): Promise<unknown> {
  const backend = pixelBackend({ rootDir: ROOT });
  const session = await backend.open({ dir: 'tests/fixtures/pixel', name: 'pixel' });
  try {
    const request = { project: 'pixel', sheet, options: { mockup: false, trim: false, noJson: false } } as RenderRequest;
    return (await renderSheet(session, request)).atlas;
  } finally {
    await session.close();
    await backend.close();
  }
}

type Tile = { frame: number; mask: number; variant: number };

// Blob: every raw mask 0..255 finds the frame of its reduced mask, and that frame is a cell the sheet has.
{
  const json = await atlasOf('tiles/path-blob.ts');
  assert.equal(parseAtlas(JSON.stringify(json), 'path-blob.json').ok, true, 'the atlas fits the strict schema: no contract change');
  const sheet = readSheet('tiles/path-blob', json);
  assert.deepEqual(sheet.warnings, [], 'read with no warning');
  const data = sheet.atlas!.meta.data!;
  assert.equal(data.role, 'tile');
  assert.equal(data.connect, 'blob');
  assert.deepEqual(data.maskBits, { N: 1, NE: 2, E: 4, SE: 8, S: 16, SW: 32, W: 64, NW: 128 });
  const tiles = data.tiles as Tile[];
  const cells = Object.keys(sheet.atlas!.frames);
  assert.equal(cells.length, 47, 'one cell for each of the 47 tiles');
  for (let mask = 0; mask < 256; mask++) {
    const found = tiles.filter((tile) => tile.mask === mask);
    assert.equal(found.length, 1, `mask ${mask} has one tile in the table`);
    assert.equal(found[0].frame, BLOB_MASKS.indexOf(reduceBlob(mask)), `mask ${mask} gives the frame of mask ${reduceBlob(mask)}`);
    assert.ok(cells[found[0].frame] !== undefined, `and that frame is a cell of the sheet`);
  }
  // Two raw masks that reduce to the same mask are the same tile; the 47 reduced masks are 47 different tiles.
  assert.equal(new Set(tiles.map((tile) => tile.frame)).size, 47);
}

// Wang: the 16 edge masks in the order the scenery uses.
{
  const json = await atlasOf('tiles/water-wang.ts');
  assert.equal(parseAtlas(JSON.stringify(json), 'water-wang.json').ok, true);
  const data = readSheet('tiles/water-wang', json).atlas!.meta.data!;
  assert.equal(data.connect, 'edges');
  assert.deepEqual(data.maskBits, { N: 1, E: 2, S: 4, W: 8 });
  assert.deepEqual((data.tiles as Tile[]).map((tile) => tile.mask), wangMasks());
  assert.deepEqual((data.tiles as Tile[]).map((tile) => tile.frame), wangMasks());
}

console.log('✨ tile table tests passed.\n');
