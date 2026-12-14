/**
 * Pixel characters on the generic rig (PIX-04, D-15, D-18, D-19, Pitfall 9, T-02-42): the pose of the rig is projected, put on whole
 * pixels (root once, joints relative to their parents), the sprite of the nearest drawn angle is moved to each joint, and the outline
 * runs once on the composed cell. The figure of the pixel fixtures is drawn with no browser; a definition with nothing to draw, or
 * with an ill-encoded sprite, is refused naming the part, the clip or the facing; and two exports at once are the same bytes.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { IndexedBuffer, isDoublePixel, outline, type PixelAsset } from '@diorama/pixel';
import {
  boneAngle,
  definePixelCharacter,
  jointLinks,
  jointsOnScreen,
  mannequin32,
  nearestAngle,
  nearestDrawn,
  placeJoints,
  placePart,
  solvePose,
  spriteBuffer,
  validatePart,
  type PixelPart,
  type PixelPartUse,
} from '@diorama/rig';
import { Camera, Frame3, facingYaw, vec3 } from '@diorama/volume';
import { parseAtlas } from '@diorama/schema';
import { decodePng } from '../../apps/cli/png.js';
import { pixelBackend } from '../../apps/cli/render/backends/pixel.js';
import { renderSheet } from '../../apps/cli/render/render-sheet.js';
import { skeleton, IDLE, figure } from '../fixtures/pixel/src/characters/figure/character';

console.log('🧪 Checking pixel characters on the generic rig ...\n');

const ROOT = resolve('.');
const FIXTURE = 'tests/fixtures/pixel';
const lock = JSON.parse(readFileSync(join(ROOT, FIXTURE, 'style.lock.json'), 'utf8'));
const created: string[] = [];

/** The figure's cell at a frame and direction, drawn in this process. */
const cellOf = (asset: PixelAsset, frame = 0, direction = 0): IndexedBuffer => asset.renderCell(frame, direction);

/** The figure of the fixtures with its own lock replaced, or its parts and clips changed. */
function character(parts: readonly PixelPartUse[] = mannequin32(), options: { lock?: unknown; clips?: Parameters<typeof figure>[0]; facings?: 1 | 4 | 8 } = {}): PixelAsset {
  return definePixelCharacter({
    lock: (options.lock ?? lock) as typeof lock,
    skeleton,
    parts,
    clips: options.clips ?? { idle: IDLE },
    ...(options.facings ? { facings: options.facings } : {}),
    width: 40,
    height: 40,
    pivot: { x: 20, y: 36 },
  });
}

/** Runs the real export command on a project folder, asynchronously, so two can run at once. */
function exportAsync(dir: string): Promise<{ status: number | null; text: string }> {
  return new Promise((done) => {
    const child = spawn('npm', ['run', '--silent', 'export', '--', dir], { cwd: ROOT, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined }, shell: process.platform === 'win32' });
    let text = '';
    child.stdout.on('data', (chunk) => (text += chunk));
    child.stderr.on('data', (chunk) => (text += chunk));
    child.on('close', (status) => done({ status, text }));
  });
}

/** Every file under a folder, by relative path, so two exports can be compared one by one. */
function filesUnder(dir: string, prefix = ''): string[] {
  return readdirSync(join(dir, prefix)).flatMap((name) => {
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(join(dir, rel)).isDirectory() ? filesUnder(dir, rel) : [rel];
  });
}

try {
  // Test 1: the figure's idle is drawn by the pixel backend with no browser; its atlas has one row, S, and an idle with a hold.
  {
    const backend = pixelBackend({ rootDir: ROOT });
    const session = await backend.open({ dir: FIXTURE, name: 'pixel' });
    try {
      const sheet = await renderSheet(session, { project: 'pixel', sheet: 'characters/figure/idle.ts', options: { mockup: false, trim: false, noJson: false } } as never);
      const atlas = sheet.atlas!;
      assert.ok(atlas, 'a pixel sheet always has an atlas');
      assert.equal(parseAtlas(JSON.stringify(atlas), 'idle.json').ok, true, 'and it fits the strict schema');
      assert.equal(atlas.meta.frameCount, 2, 'the idle is two frames');
      assert.deepEqual((atlas.meta.data as { character: { facings: string[] } }).character.facings, ['S'], 'facing S only, so the sheet is one row');
      assert.equal(atlas.meta.height, 40 + 2, 'one row of the 40 px cell and its padding');
      assert.deepEqual(atlas.meta.animations, { idle: [0, 0, 0, 1, 1] }, 'the idle holds the standing frame 3 ticks and the lowered one 2: the same index written again');
      assert.equal(atlas.meta.fps, 4);
      assert.equal(atlas.meta.filter, 'nearest');
      assert.equal(decodePng(Buffer.from(sheet.pages[0])).indices !== undefined, true, 'the file is an indexed PNG');
    } finally {
      await session.close();
      await backend.close();
    }
    // The two frames differ, and by exactly the pixel of the sinking chest (D-19: two key poses that read as two).
    const asset = figure({ idle: IDLE });
    const [a, b] = [cellOf(asset, 0), cellOf(asset, 1)];
    assert.notDeepEqual(a.data, b.data, 'the two frames are not the same picture');
    // Nothing is drawn twice: the same frame drawn again is the same pixels.
    assert.deepEqual(cellOf(asset, 0).data, a.data);
  }

  // Test 2: Pitfall 9, relative rounding. A limb that only moves as a whole keeps its whole-pixel offsets; rounding every joint alone does not.
  {
    const camera = new Camera({ tilt: 45 }).at({ x: 20, y: 36 });
    const links = jointLinks(skeleton);
    const parentOf = new Map(links.map((link) => [link.name, link.parent]));
    const frame = Frame3.facing(vec3(0, 0, 0), facingYaw(0, 1));
    const offsets = (t: number) => {
      const joints = jointsOnScreen(solvePose(skeleton, frame, IDLE.clip.drive(t)), skeleton, camera);
      return new Map(links.filter((link) => link.parent !== null).map((link) => [link.name, { x: joints[link.name].x - joints[link.parent!].x, y: joints[link.name].y - joints[link.parent!].y }]));
    };
    const rest = offsets(0);
    for (let step = 1; step < 16; step++) {
      const now = offsets(step / 16);
      for (const [name, offset] of now) {
        const parent = parentOf.get(name)!;
        // Every joint keeps its distance from its parent through the loop, except the chest from the pelvis: that one is the breath.
        if (name === 'chest') continue;
        assert.deepEqual(offset, rest.get(name), `${name} stays ${JSON.stringify(rest.get(name))} from ${parent} at t=${step}/16`);
      }
    }
    // The breath is the one change: the chest sinks by a whole pixel against the pelvis.
    const sunk = offsets(0.5);
    assert.equal(sunk.get('chest')!.y - rest.get('chest')!.y, 1, 'the chest sinks one pixel at the low point of the idle');
    assert.equal(sunk.get('chest')!.x, rest.get('chest')!.x);

    // The same guarantee on a bare limb: moving it by a fraction of a pixel never changes its whole-pixel length, while absolute rounding does.
    const links2 = [{ name: 'root', parent: null }, { name: 'tip', parent: 'root' }];
    const lengths = new Set<number>();
    const absolute = new Set<number>();
    for (let shift = 0; shift < 10; shift++) {
      const dy = shift / 10;
      const root = { x: 10.4, y: 10.4 + dy };
      const tip = { x: 10.4, y: 15.8 + dy };
      const placed = placeJoints({ root, tip }, links2);
      lengths.add(placed.tip.y - placed.root.y);
      absolute.add(Math.round(tip.y) - Math.round(root.y));
    }
    assert.deepEqual([...lengths], [5], 'relative rounding keeps the limb 5 px long however it is shifted');
    assert.ok(absolute.size > 1, 'rounding each joint alone changes its length with the shift: the flicker this avoids');
    // The root is rounded once and never to negative zero.
    assert.ok(Object.is(placeJoints({ root: { x: -0.2, y: 0.4 }, tip: { x: -0.2, y: 0.4 } }, links2).root.x, 0), 'a root at -0.2 is 0, not -0');
    // T-02-42: a joint listed before its parent, a missing joint and a joint with no parent in the list are refused by name.
    assert.throws(() => placeJoints({ root: { x: 0, y: 0 }, tip: { x: 1, y: 1 } }, [{ name: 'tip', parent: 'root' }, { name: 'root', parent: null }]), /joint "tip" comes before its parent "root"/);
    assert.throws(() => placeJoints({ root: { x: 0, y: 0 } }, links2), /joint "tip" has no finite position/);
    assert.throws(() => placeJoints({ root: { x: 0, y: 0 }, tip: { x: Number.NaN, y: 0 } }, links2), /joint "tip" has no finite position/);
  }

  // Test 3: the outline runs once, on the composed cell. No part has the outline token; one pass over the parts' cell is the whole outline;
  // and the line has no double and is a single pixel thick.
  {
    const withOutline = (outlineRule: unknown) => ({ ...lock, outline: outlineRule });
    const single = character(mannequin32(), { lock: withOutline({ mode: 'single', token: 'neutral.0' }) });
    const bare = character(mannequin32(), { lock: withOutline({ mode: 'none' }) });
    const ink = single.palette.index('neutral.0');
    for (const use of mannequin32()) {
      for (const view of Object.values(use.views)) {
        if (view === 'absent') continue;
        for (const sprite of Object.values(view.sprites)) {
          assert.equal(spriteBuffer(sprite, single.palette).data.includes(ink), false, `${use.id}: a part does not carry the outline token before it is composed`);
        }
      }
    }
    for (let frame = 0; frame < 2; frame++) {
      const parts = cellOf(bare, frame);
      const finished = cellOf(single, frame);
      assert.equal(parts.data.includes(ink), false, 'the composed cell has no outline until the pass runs');
      const expected = new IndexedBuffer(parts.width, parts.height);
      expected.data.set(parts.data);
      outline(expected, { mode: 'single', color: ink });
      assert.deepEqual(finished.data, expected.data, `frame ${frame}: the line is one pass of the outline over the composed parts, not a pass for each part`);
      let thick = 0;
      for (let y = 0; y < finished.height - 1; y++) {
        for (let x = 0; x < finished.width - 1; x++) {
          if ([finished.get(x, y), finished.get(x + 1, y), finished.get(x, y + 1), finished.get(x + 1, y + 1)].every((index) => index === ink)) thick++;
        }
      }
      assert.equal(thick, 0, `frame ${frame}: the line is 1 px thick, with no 2 x 2 block of it`);
      let doubles = 0;
      for (let y = 0; y < finished.height; y++) for (let x = 0; x < finished.width; x++) if (finished.get(x, y) === ink && isDoublePixel(finished, x, y, (index) => index === ink)) doubles++;
      assert.equal(doubles, 0, `frame ${frame}: the line has no double`);
      assert.ok(finished.data.filter((index) => index === ink).length > 60, 'and there is a line');
    }
    // The figure is drawn on whole pixels from tokens: nothing in the real cell is outside the lock's tokens.
    assert.ok(cellOf(figure({ idle: IDLE })).data.every((index) => index <= 32));
  }

  // Test 4: angles are whole step indices, and the sprite is the one drawn nearest.
  {
    assert.equal(nearestAngle(22.4, 45), 0);
    assert.equal(nearestAngle(22.6, 45), 1);
    assert.equal(nearestAngle(22.5, 45), 1, 'halfway rounds up');
    assert.equal(nearestAngle(359, 45), 0, 'the circle closes: 359 degrees is the angle 0');
    assert.equal(nearestAngle(337.4, 45), 7);
    assert.equal(nearestAngle(337.5, 45), 0);
    assert.equal(nearestAngle(-10, 45), 0);
    assert.equal(nearestAngle(11.2, 22.5), 0);
    assert.equal(nearestAngle(11.3, 22.5), 1);
    assert.equal(nearestAngle(90, 22.5), 4);
    for (const angle of [0, 0.1, 44.9, 90, 179.99, 270, 359.99]) assert.ok(Number.isInteger(nearestAngle(angle, 45)), `${angle} gives a whole index`);
    assert.throws(() => nearestAngle(Number.NaN, 45), /finite number of degrees/);
    assert.equal(boneAngle({ x: 5, y: 5 }, { x: 5, y: 9 }), 90, 'down on the screen is 90 degrees');
    assert.equal(boneAngle({ x: 5, y: 5 }, { x: 5, y: 1 }), 270, 'up is 270');
    assert.equal(boneAngle({ x: 5, y: 5 }, { x: 5, y: 5 }), 0, 'a bone that projects to a point has no direction');

    const sprite = { rows: ['#'], legend: { '#': 'skin.1' }, anchor: { x: 0, y: 0 } };
    const part: PixelPart = { slot: 'forearm', step: 45, sprites: { 1: sprite, 7: sprite }, mirrorOk: true };
    assert.equal(nearestDrawn(part, 0, 'forearm'), 1, 'two drawn angles equally near: the lower index');
    assert.equal(nearestDrawn(part, 6, 'forearm'), 7);
    assert.equal(nearestDrawn(part, 3, 'forearm'), 1, 'going round the circle either way: 3 is 2 from 1 and 4 from 7');
    assert.equal(nearestDrawn(part, 5, 'forearm'), 7);
    // A part with no drawn angle is refused, by its name, when it is checked and when it is defined.
    const empty: PixelPart = { slot: 'forearm', step: 45, sprites: {}, mirrorOk: true };
    assert.throws(() => validatePart(empty, 'armR.fore'), /part "armR\.fore" has no drawn angle/);
    assert.throws(() => nearestDrawn(empty, 0, 'armR.fore'), /part "armR\.fore" has no drawn angle/);
    const uses = mannequin32();
    const hollow = uses.map((use) => (use.id === 'armR.fore' ? { ...use, views: { S: empty } } : use));
    assert.throws(() => character(hollow), /part "armR\.fore \(S\)" has no drawn angle/);

    // The sprite drawn for the nearest angle is the one on the cell: an arm hanging down uses the sprite drawn for 90 degrees and never the one drawn for 270.
    const down = { rows: ['D'], legend: { D: 'red.1' }, anchor: { x: 0, y: 0 } };
    const up = { rows: ['U'], legend: { U: 'green.1' }, anchor: { x: 0, y: 0 } };
    const probe = definePixelCharacter({
      lock, skeleton, width: 40, height: 40, pivot: { x: 20, y: 36 }, clips: { idle: IDLE },
      parts: [{ id: 'probe', bone: { from: 'armR.shoulder', to: 'armR.elbow' }, views: { S: { slot: 'upperArm', step: 45, sprites: { 2: down, 6: up }, mirrorOk: false } } }],
    });
    const cell = cellOf(probe);
    assert.ok(cell.data.includes(probe.palette.index('red.1')), 'the arm hangs down: the sprite drawn for 90 degrees is on the cell');
    assert.equal(cell.data.includes(probe.palette.index('green.1')), false, 'and the one drawn for 270 degrees is not');

    // A part is only moved: its pixels land on the cell untouched, the anchor on the joint, and what is past the edge is clipped.
    const flag = { rows: ['ab', 'cd', 'ef'], legend: { a: 'red.1', b: 'red.2', c: 'blue.1', d: 'blue.2', e: 'green.1', f: 'green.2' }, anchor: { x: 1, y: 1 } };
    const flagPart: PixelPart = { slot: 'hand', step: 45, sprites: { 0: flag }, mirrorOk: true };
    const target = new IndexedBuffer(6, 6);
    placePart(target, probe.palette, flagPart, 0, { x: 3, y: 3 });
    const at = (x: number, y: number) => probe.palette.nameOf(target.get(x, y));
    assert.deepEqual([at(2, 2), at(3, 2), at(2, 3), at(3, 3), at(2, 4), at(3, 4)], ['red.1', 'red.2', 'blue.1', 'blue.2', 'green.1', 'green.2'], 'the matrix is copied as it is, anchor on the joint');
    assert.equal(target.data.filter((index) => index !== 0).length, 6, 'and nothing else is drawn');
    const edge = new IndexedBuffer(2, 2);
    placePart(edge, probe.palette, flagPart, 0, { x: 0, y: 0 });
    assert.deepEqual([...edge.data].map((index) => (index ? probe.palette.nameOf(index) : '-')), ['blue.2', '-', 'green.2', '-'], 'past the edge it is clipped');
  }

  // Test 5: the empty edge. A clip with no frames, no clip at all, a facing with no sprite and a facing with nothing drawn are refused by name;
  // a part declared absent in a facing is skipped there, and a part that is neither drawn nor declared absent is an error.
  {
    assert.throws(() => character(mannequin32(), { clips: { idle: { ...IDLE, frames: 0 } } }), /clip "idle" has 0 frames/);
    assert.throws(() => character(mannequin32(), { clips: {} }), /names at least one clip/);
    assert.throws(() => character(mannequin32(), { facings: 4 }), /part "legR\.thigh" has no sprite for the facing W/);
    const absentIn = (facings: readonly string[], keep: readonly string[]): PixelPartUse[] =>
      mannequin32().map((use) => ({ ...use, views: { ...use.views, ...Object.fromEntries(facings.map((facing) => [facing, keep.includes(use.id) ? use.views.S : 'absent'])) } }));
    assert.throws(() => character(absentIn(['W', 'N', 'E'], []), { facings: 4 }), /no part is drawn in the facing W/);
    // Four facings, the head the only part seen from the back: the back row is the head and nothing else, and the front row is the whole figure.
    const sheet = character(absentIn(['W', 'N', 'E'], ['head']), { facings: 4 });
    const front = cellOf(sheet, 0, 0);
    const back = cellOf(sheet, 0, 2);
    const headOnly = character(mannequin32().filter((use) => use.id === 'head').map((use) => ({ ...use, views: { S: use.views.S } })));
    assert.equal(back.data.some((index) => index !== 0), true, 'the part that is not absent is drawn');
    assert.ok(front.data.filter((index) => index !== 0).length > 3 * back.data.filter((index) => index !== 0).length, 'the parts declared absent are skipped, not drawn as nothing');
    assert.equal(headOnly.palette.size, sheet.palette.size);
    // A view for a facing the sheet does not have is refused, and so is an unknown joint and an unknown token.
    assert.throws(() => character(mannequin32().map((use) => ({ ...use, views: { ...use.views, NE: 'absent' } }))), /part "legR\.thigh" has a view for "NE"/);
    assert.throws(() => character(mannequin32().map((use) => (use.id === 'head' ? { ...use, bone: { from: 'neck', to: 'crown' } } : use))), /part "head" is on the joint "crown"/);
    assert.throws(() => character(mannequin32(), { lock: { ...lock, palette: { ...lock.palette, tokens: Object.fromEntries(Object.entries(lock.palette.tokens).filter(([name]) => name !== 'blue.3')) } } }), /uses the token "blue\.3", and the style lock has no such token/);
    assert.throws(() => character([...mannequin32(), mannequin32()[0]]), /part "legR\.thigh" is listed twice/);
  }

  // Test 6: the encoding edge. Angles are whole step indices and legend keys are one printable ASCII character: anything else is refused at definition.
  {
    const sprite = { rows: ['#'], legend: { '#': 'skin.1' }, anchor: { x: 0, y: 0 } };
    const part = (over: Partial<PixelPart>): PixelPart => ({ slot: 'head', step: 45, sprites: { 6: sprite }, mirrorOk: true, ...over });
    validatePart(part({}), 'ok');
    validatePart(part({ step: 22.5, sprites: { 15: sprite } }), 'ok at 22.5');
    assert.throws(() => validatePart(part({ sprites: { '1.5': sprite } as never }), 'head'), /part "head" has a sprite at "1\.5": a drawn angle is a whole step index from 0 to 7/);
    assert.throws(() => validatePart(part({ sprites: { '45': sprite } as never }), 'head'), /has a sprite at "45"/, 'an angle in degrees is not an index');
    assert.throws(() => validatePart(part({ sprites: { '-1': sprite } as never }), 'head'), /has a sprite at "-1"/);
    assert.throws(() => validatePart(part({ sprites: { '8': sprite } as never }), 'head'), /has a sprite at "8".*0 to 7/);
    assert.throws(() => validatePart(part({ sprites: { '01': sprite } as never }), 'head'), /has a sprite at "01"/);
    assert.throws(() => validatePart(part({ step: 30 as never }), 'head'), /step 30: the angle step is 45 or 22\.5/);
    for (const key of [' ', 'é', '\u0007', 'ab', '']) {
      assert.throws(() => validatePart(part({ sprites: { 6: { ...sprite, legend: { [key]: 'skin.1' } } } }), 'head'), /part "head" angle 6: the legend key .* is not one printable ASCII character other than a space/, JSON.stringify(key));
    }
    assert.throws(() => validatePart(part({ sprites: { 6: { ...sprite, rows: ['##', '#'] } } }), 'head'), /row 2 has 1 characters and row 1 has 2/);
    assert.throws(() => validatePart(part({ sprites: { 6: { ...sprite, anchor: { x: 0.5, y: 0 } } } }), 'head'), /anchor is \{ x, y \} in whole pixels/);
    // At definition: the same refusals reach the character with the part's id and facing.
    const bad = mannequin32().map((use) => (use.id === 'head' ? { ...use, views: { S: part({ sprites: { '2.5': sprite } as never }) } } : use));
    assert.throws(() => character(bad), /part "head \(S\)" has a sprite at "2\.5"/);
    // The mannequin's own matrices keep to the same rules and never use the outline token.
    for (const use of mannequin32()) {
      for (const view of Object.values(use.views)) {
        if (view === 'absent') continue;
        validatePart(view, use.id);
        for (const drawn of Object.values(view.sprites)) assert.ok(!Object.values(drawn.legend).includes('neutral.0'), `${use.id} leaves neutral.0 to the outline`);
      }
    }
  }

  // The prohibition (D-15): nothing under packages/rig/src/pixel turns, resamples or reads a canvas, and nothing draws by chance or by the clock.
  {
    const files = filesUnder(join(ROOT, 'packages/rig/src/pixel')).filter((file) => file.endsWith('.ts'));
    assert.ok(files.length >= 6, 'the pixel character sources were found');
    for (const file of files) {
      const text = readFileSync(join(ROOT, 'packages/rig/src/pixel', file), 'utf8');
      assert.doesNotMatch(text, /drawImage|rotate\(|getContext|Math\.random|Date\.now|new Date/, `${file}: no pixel rotation, no canvas, no chance and no clock`);
    }
  }

  // Test 7 (backstop): two exports of the figure at the same time, in two processes, are the same bytes: the PNG and the atlas.
  {
    mkdirSync(join(ROOT, 'projects'), { recursive: true });
    const names = ['a', 'b'].map((suffix) => `zz-pixel-character-${process.pid}-${suffix}`);
    const dirs = names.map((name) => {
      const dir = join(ROOT, 'projects', name);
      created.push(dir);
      mkdirSync(join(dir, 'src'), { recursive: true });
      mkdirSync(join(dir, 'sheets'), { recursive: true });
      cpSync(join(ROOT, FIXTURE, 'style.lock.json'), join(dir, 'style.lock.json'));
      cpSync(join(ROOT, FIXTURE, 'src', 'characters'), join(dir, 'src', 'characters'), { recursive: true });
      cpSync(join(ROOT, FIXTURE, 'sheets', 'characters'), join(dir, 'sheets', 'characters'), { recursive: true });
      return dir;
    });
    const results = await Promise.all(names.map((name) => exportAsync(`projects/${name}`)));
    for (const run of results) assert.equal(run.status, 0, `the export ran:\n${run.text}`);
    const [a, b] = dirs.map((dir) => join(dir, 'assets'));
    const files = filesUnder(a).sort();
    assert.deepEqual(files, filesUnder(b).sort(), 'both exports wrote the same files');
    assert.deepEqual(files, ['characters/figure/idle.json', 'characters/figure/idle.png']);
    assert.ok(readFileSync(join(a, 'characters/figure/idle.png')).equals(readFileSync(join(b, 'characters/figure/idle.png'))), 'the PNG is the same bytes in both exports');
    // The atlas names its project; with that name set aside it is the same bytes too.
    const atlas = (dir: string, name: string) => readFileSync(join(dir, 'characters/figure/idle.json'), 'utf8').replaceAll(name, 'PROJECT');
    assert.equal(atlas(a, names[0]), atlas(b, names[1]), 'the atlas is the same bytes in both exports');
    assert.equal(JSON.parse(atlas(a, names[0])).meta.lockHash.length, 64);
  }
} finally {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
}
assert.ok(created.every((dir) => !existsSync(dir)), 'the folders the test made are gone');

console.log('✨ pixel character checks passed.\n');
