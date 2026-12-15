# Depth, contact and material: how to build what the rules ask

A piece can pass `check` and `inspect` and still look wrong: a flame on top of its lamp, a staff through a body, parts that look stacked. These recipes fix the faults of rules DP-01..DP-04, TX-03 and SV-13 (`npm run rules -- show DP-01`). Look at every facing of the one-to-one image before you call a piece done. Each snippet is the shortest form; the names (`cam`, `f`, `o`) are a camera, a frame and a stage object.

## 1. Something inside a container (DP-01, SV-13)

Mistake: the flame is one flat mark added after the whole lamp, so it lies on the roof. Fix: build the lamp from its real parts (roof, posts, base, ring, flame) and draw back to front in one fixed list. The content is painted inside the outline of the hollow, so it cannot pass the edge. Near posts and the roof come after it.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, Tube, vec3, type Placed } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const cam = new Camera();
const f = Frame3.facing(vec3(0, 0, 0), 0);
const o = new Stage(cam).object();
const at = (part: Placed, step: number) => ({ bias: cam.depth(f.at(0, 0, 0)) + step - part.depth(cam) });
const dark = { lit: '#222', base: '#222', dark: '#222' };
const hollow = Round.cylinder(f, 15, 40);
const near = new Tube([f.at(15, 0, 0), f.at(15, 0, 40)], 3);
o.add(hollow, { ramp: dark, inside: c => Polygon.circle(6, { cx: 0, cy: -10 }).draw(c, { fill: '#fc6' }) }, at(hollow, 0));
o.add(near, { ramp: dark }, at(near, 1));
```

## 2. A long part held beside a body (DP-02)

Mistake: a tube sorts by its middle, so a staff goes behind the head and over the chest in one picture. Fix: sort it whole by the side of the body it is on, in front or behind, with a bias.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, Tube, dot3, vec3 } from '@diorama/volume';
const cam = new Camera();
const f = Frame3.facing(vec3(0, 0, 0), 0);
const o = new Stage(cam).object();
const body = Round.ellipsoid(f.moved(0, 0, 20), 13, 15, 20);
const staff = new Tube([f.at(0, 19, 0), f.at(0, 19, 90)], 4);
const side = dot3(f.dir(0, 1, 0), cam.viewDir) > 0 ? 100 : -100;
o.add(body, { ramp: { lit: '#99a', base: '#667', dark: '#334' } });
o.add(staff, { ramp: { lit: '#a86', base: '#753', dark: '#421' } }, { bias: body.depth(cam) + side - staff.depth(cam) });
```

## 3. A band round a part (DP-02)

Mistake: a belt added with `on` and a large bias lies over the sleeves. Fix: paint the band inside the outline of the part it goes round, so it never leaves it and never covers what is in front of it. Only the half that faces the camera is drawn.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, vec3, visibleArc } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const cam = new Camera();
const f = Frame3.facing(vec3(0, 0, 0), 0);
const ring = (z: number) => visibleArc(cam, f.at(0, 0, z), f.forward, f.right, 14, 14, 0.3).map(p => cam.project(p));
const band = (c: CanvasRenderingContext2D) => new Polygon([...ring(10), ...ring(14).reverse()]).draw(c, { fill: '#432' });
new Stage(cam).object().add(Round.cylinder(f, 14, 30), { ramp: { lit: '#99a', base: '#667', dark: '#334' }, inside: band });
```

## 4. A mark on a round part (DP-03)

Mistake: a flat disc (`Decal`) lies on a ball, stays round at the edge and sticks out past the outline. Fix: paint the mark in the style's `inside` function, which is clipped to the part's outline, with each point put on the surface; a point on the far side goes to the edge, so the mark narrows into it.

<!-- docs:allow-long -->
```ts
import { Camera, add3, cross3, dot3, mix3, norm3, scale3, vec3, type Vec3 } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const cam = new Camera();
const radius = 22;
// A point of the surface, as a direction from the centre: one on the far side is slid to the edge.
const edge = (n: Vec3): Vec3 => (dot3(n, cam.viewDir) >= 0 ? n : norm3(add3(n, scale3(cam.viewDir, -dot3(n, cam.viewDir)))));
const spot = (c: CanvasRenderingContext2D, n: Vec3, r: number) => {
  const u = norm3(cross3(n, vec3(0, 0, 1)));
  const v = norm3(cross3(n, u));
  const ring = Array.from({ length: 24 }, (_, i) => mix3([n, Math.cos(r / radius)], [u, Math.sin(r / radius) * Math.cos((i / 24) * Math.PI * 2)], [v, Math.sin(r / radius) * Math.sin((i / 24) * Math.PI * 2)]));
  Polygon.fromPoints(ring.map(q => cam.project(scale3(edge(norm3(q)), radius)))).draw(c, { fill: '#fb4' });
};
```

## 5. Thin plates and leaves (DP-02)

Mistake: extruded plates sorted face by face cut through each other and show ticks along the edge. Fix: one flat piece for each leaf (a `Decal`), sorted at its middle, with its outline counted in the object's contour.

<!-- docs:allow-long -->
```ts
import { Camera, Decal, Stage, vec3 } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const cam = new Camera();
const leaf = new Decal(vec3(0, 0, 20), vec3(1, 0, 0), vec3(0, 0, 1), Polygon.ellipse(6, 12), vec3(0, 1, 0));
Object.assign(leaf, { silhouette: () => leaf.projected(cam) });
new Stage(cam).object().add(leaf, { fill: '#6a4' });
```

## 6. Parts that touch (DP-04)

Mistake: a lid over a jar looks stacked. Fix: paint a darker band on the jar, just under the edge of the lid, inside the jar's outline: the lid's own outline moved down.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, vec3 } from '@diorama/volume';
const cam = new Camera();
const f = Frame3.facing(vec3(0, 0, 0), 0);
const lid = Round.lathe(f.moved(0, 0, 34), [[0, 21], [5, 21], [7, 17], [8, 0.01]]);
const shade = (c: CanvasRenderingContext2D) => lid.silhouette(cam).mapVertices(p => ({ x: p.x, y: p.y + 8 })).draw(c, { fill: 'rgba(20, 16, 24, 0.5)' });
const o = new Stage(cam).object();
o.add(Round.cylinder(f, 13, 36), { ramp: { lit: '#bbb', base: '#888', dark: '#555' }, inside: shade });
```

A hand is not a ball laid next to a stick: close the fingers round the handle with three or four short creases across it, painted in the fist's `inside`, and draw the fist over the handle (`{ on: handle }`). A thing that hangs touches what holds it: its first point is the hook's last point.

## 7. A tone that does not blink (DP-02)

Mistake: a leaf's tone is chosen from its animated normal, so near the limit between two steps it blinks. Fix: choose the tone from the rest direction (the normal when the part hangs still), and let only the shape move.

## 8. Materials in gray (TX-03)

Look at `npm run contact -- <png> --gray`. Metal: `form: { highlight: { ratio: 0.12, min: 0.6, max: 1.2 } }` and a clear dark side. Cloth: `form: { highlight: false }` and a fold or two. Wood: grain lines in `inside`. Glass: a pale ramp with alpha, drawn after what is behind it, with a thin bright edge. A glow: the brightest value of the piece, on a darker one.
