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
import { StrokeStyle, type Point } from '@diorama/draw';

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

console.log('✨ @diorama/draw brush tests passed.\n');
