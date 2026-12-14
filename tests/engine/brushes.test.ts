/**
 * The brush registry of `@diorama/draw` (PNT-01, D-42).
 *
 * A stroke names its brush in `renderer`, and the registry resolves it. The ribbon and clean strokes are what
 * every volume edge and outline draws with, so they must make the same canvas calls as before the registry
 * existed: a recording context stands in for a canvas (the same calls draw the same pixels), and the hash of what it
 * recorded is kept below. The other brushes must draw the same calls for the same seed, and none may draw a
 * different pixel from a different run.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { brushes, defineBrush, describeBrush, listBrushes, StrokeStyle, type BuiltinBrushName, type Point } from '@diorama/draw';

console.log('🧪 Checking the brush registry ...\n');

// ---------------------------------------------------------------------------------------------
// The recording context: logs every method call and every property set, with its arguments.
// ---------------------------------------------------------------------------------------------

/** Rounds numbers so a last-bit difference of the platform's math does not read as a different drawing. */
function round(value: unknown): unknown {
  if (typeof value === 'number') return Math.round(value * 1e6) / 1e6;
  if (Array.isArray(value)) return value.map(round);
  return value;
}

/** A canvas context that records instead of drawing. Returns the context and its log. */
function recorder(): { ctx: CanvasRenderingContext2D; log: string[] } {
  const log: string[] = [];
  const state = new Map<string, unknown>();
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      if (state.has(prop)) return state.get(prop);
      return (...args: unknown[]) => {
        log.push(`${prop}(${JSON.stringify(round(args))})`);
      };
    },
    set(_target, prop, value) {
      if (typeof prop === 'string') {
        state.set(prop, value);
        log.push(`${prop}=${JSON.stringify(round(value))}`);
      }
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

const hash = (log: string[]): string => createHash('sha256').update(log.join('\n')).digest('hex').slice(0, 16);

/** The calls a stroke style makes for a polyline. */
function record(style: StrokeStyle, points: Point[], closed = false): string[] {
  const { ctx, log } = recorder();
  style.render(ctx, points, closed);
  return log;
}

const WAVE: Point[] = [
  { x: 4, y: 40 },
  { x: 20, y: 12 },
  { x: 38, y: 34 },
  { x: 60, y: 8 },
  { x: 84, y: 30 },
];
const TRIANGLE: Point[] = [
  { x: 10, y: 10 },
  { x: 70, y: 18 },
  { x: 36, y: 66 },
];

// ---------------------------------------------------------------------------------------------
// 1. The ribbon and clean strokes draw the calls they drew before the registry (hashes taken on the commit
//    before the registry, from the same fixed strokes).
// ---------------------------------------------------------------------------------------------

const BEFORE_THE_REGISTRY: Record<string, string> = {
  'ribbon open': 'e17360e6c020f4c3',
  'ribbon closed': '0d0965185068b6e2',
  'ribbon seeded, round join, tapered start': '8a7a8324fe04aa06',
  'clean open': '4db6eddeb8182907',
  'clean closed': '19e871fdb8b4d561',
  'default (no renderer named)': 'ffa62e1a36360d42',
};

const ribbonStrokes: Record<string, string[]> = {
  'ribbon open': record(new StrokeStyle({ renderer: 'ribbon', width: 3, color: '#223344' }), WAVE),
  'ribbon closed': record(new StrokeStyle({ renderer: 'ribbon', width: 2.5, color: '#112233' }), TRIANGLE, true),
  'ribbon seeded, round join, tapered start': record(
    new StrokeStyle({ renderer: 'ribbon', width: 4, color: '#334455', seed: 9, join: 'round', taperStart: true, caliperNoise: 0.3, passes: 2 }),
    WAVE,
  ),
  'clean open': record(new StrokeStyle({ renderer: 'clean', width: 2, color: '#445566', join: 'bevel' }), WAVE),
  'clean closed': record(new StrokeStyle({ renderer: 'clean', width: 1.5, color: '#556677' }), TRIANGLE, true),
  'default (no renderer named)': record(new StrokeStyle({ width: 2 }), WAVE),
};

for (const [name, log] of Object.entries(ribbonStrokes)) {
  assert.ok(log.length > 10, `${name}: the stroke drew something`);
  assert.equal(hash(log), BEFORE_THE_REGISTRY[name], `${name}: draws the same canvas calls as before the registry`);
}

// ---------------------------------------------------------------------------------------------
// 2. The registry: a brush is defined once, found by name, and a stroke resolves its renderer in it.
// ---------------------------------------------------------------------------------------------

// The built-ins are the four that volume textures and the ink line use. This checks the names at compile time
// (`tsc -p .` includes this file) and at run time (tsx does not type-check).
const BUILTIN_NAMES = ['bristle', 'chalk', 'clean', 'ribbon'] as const satisfies readonly BuiltinBrushName[];
const everyNameListed: [Exclude<BuiltinBrushName, (typeof BUILTIN_NAMES)[number]>] extends [never] ? true : false = true;
assert.ok(everyNameListed, 'BuiltinBrushName lists exactly the built-in brushes');
assert.deepEqual(listBrushes(), [...BUILTIN_NAMES], 'the registry lists exactly the built-in brushes, sorted');
for (const name of BUILTIN_NAMES) {
  assert.equal(describeBrush(name).builtin, true, `${name}: is marked built-in`);
  assert.ok(describeBrush(name).doc, `${name}: is documented`);
  assert.equal(brushes[name].brushName, name, `${name}: the factory names its brush`);
}
assert.deepEqual(Object.keys(brushes).sort(), [...BUILTIN_NAMES], 'the factories are the built-in brushes');

let drawn = 0;
const testBrush = defineBrush({
  name: 'test-brush',
  doc: 'counts its strokes',
  params: { dots: { default: 3, doc: 'how many dots', min: 1 } },
  draw: ({ ctx, points }, p) => {
    drawn++;
    ctx.fillRect(points[0].x, points[0].y, p.dots, p.dots);
  },
});
assert.ok(listBrushes().includes('test-brush'), 'a defined brush is listed');
assert.equal(describeBrush('test-brush').builtin, false, 'a project brush is not built-in');
assert.equal(describeBrush('test-brush').params.find(param => param.name === 'dots')?.default, 3, 'a brush describes its parameters');

const viaName = record(new StrokeStyle({ renderer: 'test-brush', dots: 5 } as ConstructorParameters<typeof StrokeStyle>[0]), WAVE);
assert.deepEqual(viaName, ['fillRect([4,40,5,5])'], 'a stroke whose renderer names the brush draws with it, with its parameter');
assert.equal(drawn, 1, 'the brush drew once');
assert.deepEqual(record(testBrush({ width: 4 }), WAVE), ['fillRect([4,40,3,3])'], 'the factory returns a StrokeStyle of the brush with its defaults');

assert.throws(
  () => defineBrush({ name: 'test-brush', doc: 'another brush with the same name', draw: () => {} }),
  /defineBrush\("test-brush"\): a different brush with this name is already registered/,
  'registering a name twice with another definition throws, and names the brush',
);

// Evaluating the same definition again (a reloaded module) is harmless; replacing it on purpose needs `override`.
const sameDraw = ({ ctx, points }: { ctx: CanvasRenderingContext2D; points: Point[] }) => ctx.fillRect(points[0].x, points[0].y, 1, 1);
defineBrush({ name: 'test-same', draw: sameDraw });
assert.doesNotThrow(() => defineBrush({ name: 'test-same', draw: sameDraw }), 'the same definition twice is silent');
assert.doesNotThrow(() => defineBrush({ name: 'test-same', doc: 'replaced', draw: sameDraw, override: true }), 'override replaces on purpose');

assert.throws(() => new StrokeStyle({ renderer: 'no-such-brush' }).render(recorder().ctx, WAVE), /Unknown brush "no-such-brush"\. Registered brushes: .*bristle, chalk, clean/, 'an unknown renderer throws and lists the registered brushes');
assert.throws(() => new StrokeStyle({ renderer: 'stamp' }).render(recorder().ctx, WAVE), /Unknown brush "stamp"/, 'the stamp brush is not part of the draw package');
assert.throws(() => defineBrush({ name: '', draw: () => {} }), /"name" is required/, 'a brush needs a name');
assert.throws(() => defineBrush({ name: 'test-orphan', extends: 'no-such-brush' }), /parent brush "no-such-brush" is not defined/, 'a brush cannot extend one that is not defined');

// A brush can extend a built-in and reshape the line before it draws: each segment goes through the parent's draw.
const halves = defineBrush({
  name: 'test-halves',
  extends: 'clean',
  path: ({ points }) => [points.slice(0, 3), points.slice(2)],
});
const halvesLog = record(halves({ width: 3, color: '#778899' }), WAVE);
assert.equal(halvesLog.filter(call => call === 'stroke([])').length, 2, 'a geometry hook splits the line into two strokes of the parent brush');
assert.ok(halvesLog.includes('lineWidth=3'), 'the parent draws with the width the child was given');

// `.with` derives a style and keeps what was set.
const derived = new StrokeStyle({ renderer: 'clean', width: 2 }).with({ width: 5 });
assert.equal(derived.width, 5, 'with() overrides');
assert.equal(derived.renderer, 'clean', 'with() keeps the renderer');

// ---------------------------------------------------------------------------------------------
// 3. Every built-in brush draws the same calls for the same seed, and chalk and bristle draw other calls for another.
// ---------------------------------------------------------------------------------------------

for (const name of BUILTIN_NAMES) {
  const draw = (seed: number) => record(new StrokeStyle({ renderer: name, width: 6, color: '#334455', seed }), WAVE);
  const first = draw(11);
  assert.ok(first.length > 4, `${name}: draws something`);
  assert.deepEqual(draw(11), first, `${name}: the same seed draws the same calls twice`);
  assert.ok(record(brushes[name]({ seed: 11 }), WAVE).length > 4, `${name}: the factory draws too`);
  if (name === 'chalk' || name === 'bristle') {
    assert.notEqual(hash(draw(12)), hash(first), `${name}: another seed draws other marks`);
  }
  const closed = record(new StrokeStyle({ renderer: name, width: 4, seed: 3 }), TRIANGLE, true);
  assert.deepEqual(record(new StrokeStyle({ renderer: name, width: 4, seed: 3 }), TRIANGLE, true), closed, `${name}: a closed loop draws the same calls twice`);
}
assert.deepEqual(record(new StrokeStyle({ renderer: 'chalk' }), [{ x: 1, y: 1 }]), [], 'a stroke of one point draws nothing');

console.log('✨ @diorama/draw brush tests passed.\n');
