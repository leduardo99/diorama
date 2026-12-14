/**
 * The two shape helpers a cutout piece needs, ported from NoctAssetForge (PNT-01 narrowed by D-42, D-41): `mirror` and
 * `revolve` of `ops/symmetry.ts`, which build a symmetric closed shape from half a contour, and `Group`, which moves,
 * turns and draws several shapes as one. A recording context stands in for a canvas: the same calls draw the same
 * pixels.
 */

import assert from 'node:assert/strict';
import { Group, Path, Polygon, ShapeStyle, StrokeStyle, mirror, revolve, type Point } from '@diorama/draw';

console.log('🧪 Checking symmetry and groups ...\n');

/** A canvas context that records every call and every property set. */
function recorder(): { ctx: CanvasRenderingContext2D; log: string[] } {
  const log: string[] = [];
  const state = new Map<string, unknown>();
  const round = (value: unknown): unknown => (typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : Array.isArray(value) ? value.map(round) : value);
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

const EPS = 1e-6;
const key = (p: Point) => `${Math.round(p.x / EPS)},${Math.round(p.y / EPS)}`;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;

/** True when every point has its reflection about a vertical (`x`) or horizontal (`y`) line in the set. */
function symmetricAbout(points: Point[], axis: 'x' | 'y', at: number): boolean {
  const have = new Set(points.map(key));
  return points.every(p => have.has(key(axis === 'x' ? { x: 2 * at - p.x, y: p.y } : { x: p.x, y: 2 * at - p.y })));
}

// ---------------------------------------------------------------------------------------------
// 1. mirror: half a contour becomes a full closed outline, exactly symmetric.
// ---------------------------------------------------------------------------------------------

const half = new Path([{ x: 6, y: 0 }, { x: 2, y: 8 }, { x: 4, y: 16 }, { x: 6, y: 20 }]);
const full = mirror(half, { close: true });
assert.ok(full.closed, 'mirror of a path with close: true is a closed path');
assert.equal(full.points.length, 6, 'the join points are not repeated: 4 + 4 points, minus the two shared and the repeated start');
assert.ok(symmetricAbout(full.points, 'x', 6), 'the path is symmetric about the line it was mirrored on, vertex for vertex');
assert.deepEqual([Math.min(...full.points.map(p => p.x)), Math.max(...full.points.map(p => p.x))], [2, 10], 'the half grew to twice its width');
assert.equal(half.points.length, 4, 'mirror does not change the path it was given');
assert.ok(!mirror(half).closed, 'without close the result is an open path');

const lower = new Path([{ x: 0, y: 0 }, { x: 5, y: 3 }, { x: 10, y: 0 }]);
const both = mirror(lower, { axis: 'y', at: 0, close: true });
assert.ok(symmetricAbout(both.points, 'y', 0), 'axis y reflects top and bottom about the line y = at');
const rightHalf = new Path([{ x: 10, y: 0 }, { x: 14, y: 6 }, { x: 10, y: 12 }]);
const flippedSide = mirror(rightHalf, { side: 'min', close: true });
assert.ok(symmetricAbout(flippedSide.points, 'x', 10), 'side: min mirrors a right half about its left edge');

const bounds = (shape: { bounds: { minX: number; maxX: number; minY: number; maxY: number } }) => shape.bounds;
const leftBlock = Polygon.fromPoints([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }, { x: 0, y: 20 }]);
const whole = mirror(leftBlock);
assert.ok(near(bounds(whole).minX, 0) && near(bounds(whole).maxX, 20), 'mirror of a shape is the union of the shape and its reflection (twice as wide)');
assert.ok(near(whole.center.x, 10), 'the union is centered on the mirror line');
assert.equal(whole.regions.length, 1, 'two halves that touch become one region');
assert.ok(symmetricAbout(whole.toPoints(), 'x', 10), 'the shape is symmetric about the mirror line, within 1e-6');
const offAxis = bounds(mirror(leftBlock, { at: 4 }));
assert.ok(near(offAxis.minX, -2) && near(offAxis.maxX, 10), 'at: puts the mirror line where it is told (the block 0..10 mirrored about 4 reaches -2)');

const lathe = revolve(new Path([{ x: 0, y: 0 }, { x: 6, y: 4 }, { x: 4, y: 12 }, { x: 0, y: 16 }]));
assert.ok(near(bounds(lathe).minX, -6) && near(bounds(lathe).maxX, 6), 'revolve mirrors the profile about its min edge: the vase is twice the profile wide');
assert.ok(symmetricAbout(lathe.toPoints(), 'x', 0), 'the lathe is symmetric about its axis');
assert.equal(lathe.regions.length, 1, 'a lathe is one closed shape');

// ---------------------------------------------------------------------------------------------
// 2. Group: several shapes move, turn and draw as one.
// ---------------------------------------------------------------------------------------------

const box = () => Polygon.fromPoints([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
const tri = () => Polygon.fromPoints([{ x: 30, y: 20 }, { x: 40, y: 20 }, { x: 35, y: 35 }]);

const group = new Group([box(), tri()]);
assert.deepEqual([bounds(group).minX, bounds(group).minY, bounds(group).maxX, bounds(group).maxY], [0, 0, 40, 35], 'the bounds of a group are the union of its children');
assert.deepEqual(group.center, { x: 20, y: 17.5 }, 'the center is the center of the union');
assert.deepEqual(new Group().bounds.width, 0, 'an empty group has empty bounds');

// One transform moves both children exactly as it moves each one alone.
const alone = [box().translate(5, 7), tri().translate(5, 7)];
group.translate(5, 7);
group.items.forEach((item, k) => assert.deepEqual((item as Polygon).toPoints(), alone[k].toPoints(), `translate: child ${k} moved by the group's offset`));
assert.deepEqual(bounds(group).minX, 5, 'the group bounds follow the move');

const pivot = { x: 0, y: 0 };
const turned = [box().translate(5, 7).rotate(90, pivot), tri().translate(5, 7).rotate(90, pivot)];
group.rotate(90, pivot);
group.items.forEach((item, k) => {
  (item as Polygon).toPoints().forEach((p, n) => {
    const want = turned[k].toPoints()[n];
    assert.ok(near(p.x, want.x) && near(p.y, want.y), `rotate: child ${k} vertex ${n} turned about the shared pivot`);
  });
});

// Without a pivot the group turns about its own center: the children keep their places relative to one another.
const spread = (g: Group) => Math.hypot(...(['x', 'y'] as const).map(c => (g.items[0] as Polygon).vertex(0)[c] - (g.items[1] as Polygon).vertex(0)[c]));
const ref = new Group([box(), tri()]);
const d0 = spread(ref);
ref.rotate(77);
assert.ok(near(spread(ref), d0), 'turning a group keeps the distance between its children');
ref.scale(2);
assert.ok(near(spread(ref), d0 * 2), 'scaling a group scales the distance between its children');

// moveTo and anchors.
const g3 = new Group([box(), tri()]);
g3.moveTo({ x: 100, y: 100 });
assert.ok(near(g3.center.x, 100) && near(g3.center.y, 100), 'moveTo puts the group center on the target');
g3.setAnchor('hand', { x: 105, y: 110 });
g3.translate(1, 2);
assert.deepEqual(g3.anchor('hand'), { x: 106, y: 112 }, 'a custom anchor follows the group');
assert.deepEqual(g3.anchorNames, ['hand'], 'the group lists its custom anchors');
const copy = g3.clone();
copy.translate(50, 0);
assert.deepEqual(g3.anchor('hand'), { x: 106, y: 112 }, 'a clone is independent of the group it came from');
assert.deepEqual(copy.anchor('hand'), { x: 156, y: 112 }, 'a clone keeps the custom anchors');

// Nesting and removal.
const inner = new Group([box()]);
const outer = new Group([inner, tri()]);
assert.equal(outer.flatten().length, 2, 'flatten lists the leaf shapes of nested groups');
assert.ok(near(bounds(outer).minX, 0) && near(bounds(outer).maxX, 40), 'a nested group counts in the bounds');
outer.remove(inner);
assert.equal(outer.items.length, 1, 'remove takes a child out');

// Drawing: a group draws what its children draw, each with the style it carries or the fallback.
const fillStyle = new ShapeStyle({ fill: '#aa3300', stroke: { color: '#220000', width: 2 } });
const sketch = (draw: (ctx: CanvasRenderingContext2D) => void) => {
  const { ctx, log } = recorder();
  draw(ctx);
  return log;
};
const grouped = sketch(ctx => new Group([box(), tri()]).draw(ctx, fillStyle));
const separate = sketch(ctx => {
  box().draw(ctx, fillStyle);
  tri().draw(ctx, fillStyle);
});
assert.ok(grouped.length > 10, 'a group draws its children');
assert.deepEqual(grouped, separate, 'a group draws exactly the calls its children draw one after another');

const own = sketch(ctx => new Group([{ item: box(), style: new ShapeStyle({ fill: '#00aa33' }) }, tri()]).draw(ctx, fillStyle));
const ownSeparate = sketch(ctx => {
  box().draw(ctx, new ShapeStyle({ fill: '#00aa33' }));
  tri().draw(ctx, fillStyle);
});
assert.deepEqual(own, ownSeparate, 'a child with its own style draws with it, the others with the fallback');

const lines = new Group([new Path([{ x: 0, y: 0 }, { x: 20, y: 10 }]), box()]);
const stroked = sketch(ctx => lines.stroke(ctx, new StrokeStyle({ width: 2, color: '#112233' })));
const strokedSeparate = sketch(ctx => {
  new Path([{ x: 0, y: 0 }, { x: 20, y: 10 }]).stroke(ctx, new StrokeStyle({ width: 2, color: '#112233' }));
  box().stroke(ctx, new StrokeStyle({ width: 2, color: '#112233' }));
});
assert.deepEqual(stroked, strokedSeparate, 'stroke strokes every child with one style');

console.log('✨ @diorama/draw symmetry and group tests passed.\n');
