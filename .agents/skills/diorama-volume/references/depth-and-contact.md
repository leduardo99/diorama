# Depth, contact and material: how to build what the rules ask

A piece can pass `check` and `inspect` and still look wrong: a flame on top of its lamp, a staff through a body, parts that look stacked. These recipes fix the faults of rules DP-01..DP-04, TX-03 and SV-13 (`npm run rules -- show DP-01`). Look at every facing of the one-to-one image before you call a piece done. In the snippets, `facing` is the yaw the sheet is rendered at, and each one draws a complete picture with `stage.draw(ctx)`.

The snippets stand alone so they compile here, so they write a `new Camera(...)` and raw colors. In a project, use the theme's `CAMERA.at(origin)` and `VOLUMES.*`, `RAMPS.*` and `PALETTES.*` from `src/theme.ts` instead: `npm run check` rejects raw colors and a camera made inside an asset.

## 1. Something inside a container (DP-01, SV-13)

Mistake: the flame is one flat mark added after the whole lamp, so it lies on the roof, and the lamp is a glowing blob with a lid. Fix: build the real parts (base, posts, roof) and draw back to front in one list of steps. Which post is far and which is near changes with the facing: a post is near when its outer side faces the camera or is exactly edge-on (an edge-on post counts as near, so it is whole and not cut by the hollow's outline). Far posts and the light are painted inside the hollow's outline, near posts come after it.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, Tube, dot3, vec3, type Placed } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const o = stage.object();
const at = (part: Placed, step: number) => ({ bias: cam.depth(f.at(0, 0, 0)) + step - part.depth(cam) });
const dark = { lit: '#222', base: '#222', dark: '#222' };
const metal = { lit: '#ccd', base: '#889', dark: '#445' };
const posts = [0, 1, 2, 3].map(i => {
  const a = ((i + 0.5) / 4) * Math.PI * 2;
  const tube = new Tube([f.at(Math.cos(a) * 15, Math.sin(a) * 15, 0), f.at(Math.cos(a) * 15, Math.sin(a) * 15, 40)], 3);
  return { tube, near: dot3(f.dir(Math.cos(a), Math.sin(a), 0), cam.viewDir) > -1e-6 };
});
const hollow = Round.cylinder(f, 15, 40);
const light = (c: CanvasRenderingContext2D) => {
  for (const p of posts) if (!p.near) p.tube.draw(c, cam, { ramp: dark });
  const m = cam.project(f.at(0, 0, 14));
  Polygon.circle(7, { cx: m.x, cy: m.y }).draw(c, { fill: '#fc6' });
};
const base = Round.cylinder(f.moved(0, 0, -4), 18, 4);
const roof = Round.lathe(f.moved(0, 0, 40), [[0, 18], [12, 0.01]]);
o.add(hollow, { ramp: dark, inside: light }, at(hollow, 0));
o.add(base, { ramp: metal }, at(base, -1));
for (const p of posts) if (p.near) o.add(p.tube, { ramp: metal }, at(p.tube, 1));
o.add(roof, { ramp: metal }, at(roof, 3));
stage.draw(ctx);
```

## 2. A long part held beside a body (DP-02)

Mistake: a tube sorts by its middle, so a staff goes behind the head and over the chest in one picture. Fix: sort it whole by the side of the body it is on, in front or behind.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, Tube, dot3, vec3 } from '@diorama/volume';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const o = stage.object();
const body = Round.ellipsoid(f.moved(0, 0, 20), 13, 15, 20);
const staff = new Tube([f.at(0, 19, 0), f.at(0, 19, 90)], 4);
const side = dot3(f.dir(0, 1, 0), cam.viewDir) > 0 ? 100 : -100;
o.add(body, { ramp: { lit: '#99a', base: '#667', dark: '#334' } });
o.add(staff, { ramp: { lit: '#a86', base: '#753', dark: '#421' } }, { bias: body.depth(cam) + side - staff.depth(cam) });
stage.draw(ctx);
```

## 3. A band round a part (DP-02)

Mistake: a belt added with `on` and a large bias lies over the sleeves. Fix: paint the band inside the outline of the part it goes round, so it never leaves it and never covers what is in front of it. Only the half that faces the camera is drawn.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, vec3, visibleArc } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const ring = (z: number) => visibleArc(cam, f.at(0, 0, z), f.forward, f.right, 14, 14, 0).map(p => cam.project(p));
const band = (c: CanvasRenderingContext2D) => new Polygon([...ring(10), ...ring(14).reverse()]).draw(c, { fill: '#432' });
stage.object().add(Round.cylinder(f, 14, 30), { ramp: { lit: '#99a', base: '#667', dark: '#334' }, inside: band });
stage.draw(ctx);
```

## 4. A mark on a round part (DP-03)

Mistake: a flat disc (`Decal`) lies on a ball, stays round at the edge and sticks out past the outline. Fix: paint the mark in the style's `inside` function, which is clipped to the part's outline, with each point put on the surface. A point on the far side is slid to the edge of the ball so the mark narrows into it, and a mark wholly on the far side is skipped (otherwise it fills the whole outline).

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, add3, cross3, dot3, mix3, norm3, scale3, vec3, type Vec3 } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const radius = 22;
const centre = f.at(0, 0, radius);
const edge = (n: Vec3): Vec3 => (dot3(n, cam.viewDir) >= 0 ? n : norm3(add3(n, scale3(cam.viewDir, -dot3(n, cam.viewDir)))));
const spot = (c: CanvasRenderingContext2D, deg: number, elev: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  const e = (elev * Math.PI) / 180;
  const n = norm3(f.dir(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)));
  const u = norm3(cross3(n, vec3(0, 0, 1)));
  const v = norm3(cross3(n, u));
  const k = r / radius;
  if (dot3(n, cam.viewDir) < -Math.sin(k)) return;
  const ring = Array.from({ length: 24 }, (_, i) => mix3([n, Math.cos(k)], [u, Math.sin(k) * Math.cos((i / 24) * Math.PI * 2)], [v, Math.sin(k) * Math.sin((i / 24) * Math.PI * 2)]));
  Polygon.fromPoints(ring.map(q => cam.project(add3(centre, scale3(edge(norm3(q)), radius))))).draw(c, { fill: '#fb4' });
};
const paint = (c: CanvasRenderingContext2D) => [[-42, 12, 12], [42, 12, 12], [0, -38, 8], [180, 15, 10]].forEach(([d, e, r]) => spot(c, d, e, r));
stage.object().add(Round.ellipsoid(f.moved(0, 0, radius), radius, radius, radius), { ramp: { lit: '#99a', base: '#667', dark: '#334' }, inside: paint });
stage.draw(ctx);
```

## 5. Thin plates and leaves (DP-02)

Mistake: extruded plates sorted face by face cut through each other and show ticks along the edge. Fix: one flat piece per leaf (a `Decal`), sorted at its middle, with its outline counted in the object's contour. A `Decal` draws only while its normal faces the camera, so give it the normal turned towards the camera: the leaf is drawn from either side. Seen exactly edge-on, a flat leaf is a line, and that is right.

<!-- docs:allow-long -->
```ts
import { Camera, Decal, Frame3, Stage, scale3, vec3 } from '@diorama/volume';
import { Polygon } from '@diorama/draw';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const o = stage.object();
const leaf = (turn: number, tone: string) => {
  const g = f.turned(turn);
  const n = g.dir(0, 1, 0);
  const blade = new Decal(g.at(0, 0, 22), g.dir(1, 0, 0), g.dir(0, 0, -1), Polygon.ellipse(7, 14), cam.faces(n) ? n : scale3(n, -1));
  Object.assign(blade, { silhouette: () => blade.projected(cam) });
  o.add(blade, { fill: tone, stroke: { color: '#142', width: 0.9 } });
};
leaf(0, '#6a4');
leaf(70, '#4a6');
stage.draw(ctx);
```

## 6. Parts that touch (DP-04)

Mistake: a lid over a jar looks stacked, and a hand is a ball laid next to a stick. Fix: paint a darker band on the jar just under the edge of the lid (the lid's outline moved down), inside the jar's outline. Close the fingers round the handle with three or four short creases across it, painted in the fist's `inside`. A thing that hangs starts at the last point of what holds it.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, vec3 } from '@diorama/volume';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const lid = Round.lathe(f.moved(0, 0, 34), [[0, 21], [5, 21], [7, 17], [8, 0.01]]);
const shade = (c: CanvasRenderingContext2D) => lid.silhouette(cam).mapVertices(p => ({ x: p.x, y: p.y + 8 })).draw(c, { fill: 'rgba(20, 16, 24, 0.5)' });
const o = stage.object();
const jar = Round.cylinder(f, 13, 36);
o.add(jar, { ramp: { lit: '#bbb', base: '#888', dark: '#555' }, inside: shade });
o.add(lid, { ramp: { lit: '#a86', base: '#753', dark: '#421' } }, { on: jar });
stage.draw(ctx);
```

## 7. A tone that does not blink (DP-02)

Mistake: a leaf's tone is chosen from its animated normal, so near the limit between two steps it blinks. Fix: choose the tone from the normal at rest and let only the shape move.

## 8. Materials in gray (TX-03, SV-13)

Look at `npm run contact -- <png> --gray`. Give each material its own shape and mark:
- Metal (a pot): a dark open mouth, hard handles, a narrow white streak along the lit side and a hard dark step on the other.
- Cloth (a tied sack): no highlight, a soft wide shadow, fold lines gathering at the tie.
- Wood (a log): grain lines down the side and rings on the end, drawn as flat discs `{ on: log }`.
- Glow (an ember): dark lumps, and the brightest value of the piece at the heart of the lit one.
- Glass is the hardest: it is drawn after what is behind it, with a pale see-through ramp, a thin bright edge and a streak of light.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, vec3 } from '@diorama/volume';
import { alpha } from '@diorama/draw';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const o = stage.object();
const liquid = Round.lathe(f.moved(0, 0, 0.6), [[0, 6.4], [1.5, 8], [12, 8], [13, 7.5]]);
const glass = Round.lathe(f, [[0, 8], [2, 9.5], [17, 9.5], [21, 5], [28, 3.2], [30, 3.8]]);
const pale = { lit: alpha('#fff', 0.34), base: alpha('#fff', 0.2), dark: alpha('#fff', 0.1) };
o.add(liquid, { ramp: { lit: '#fd9', base: '#eb5', dark: '#a60' } });
const streak = (c: CanvasRenderingContext2D) => {
  const p = cam.project(f.at(0, 0, 0));
  c.strokeStyle = alpha('#fff', 0.8);
  c.lineWidth = 1.6;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(p.x - 5, p.y - 22);
  c.lineTo(p.x - 5.5, p.y - 5);
  c.stroke();
};
o.add(glass, { ramp: pale, stroke: { color: alpha('#fff', 0.8), width: 0.9 }, form: { highlight: false }, inside: streak }, { bias: 60 });
stage.draw(ctx);
```

## 9. A limb that swings keeps clear of the body (DP-02)

Mistake: a free hand swings back and forth beside a skirt on a path that runs inside the skirt, so in some frames it is hidden by the body and in the next it is back. The order of the parts was right: the hand really was inside the body. Fix: give the hand a path that stays outside the widest part of the body plus the hand's own radius, in every frame: a target beside the body and wide of the skirt, with the elbow pointing out. Measure the widest part over the whole clip (a cloak or a skirt swings), not at rest. Look at all 8 facings and at three frames of the swing (back, middle, forward): the hand is there in every one.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, Tube, vec3 } from '@diorama/volume';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const cloth = { ramp: { lit: '#99a', base: '#667', dark: '#334' } };
const hand = { ramp: { lit: '#fc6', base: '#da4', dark: '#842' } };
const skirt = Round.lathe(f, [[0, 16], [14, 13], [26, 9]]);
const widest = 16;
const reach = 4.5;
const out = widest + reach + 2;
const body = stage.object();
body.add(skirt, cloth);
body.add(Round.ellipsoid(f.moved(0, 0, 38), 9, 9, 12), cloth, { on: skirt });
for (const swing of [-1, 0, 1]) {
  const arm = stage.object();
  arm.add(new Tube([f.at(0, -9, 36), f.at(4 * swing, -out - 2, 28), f.at(13 * swing, -out, 17)], 2.4), hand);
  arm.add(Round.ellipsoid(f.moved(13 * swing, -out, 17), reach, reach, reach), hand);
}
stage.draw(ctx);
```

## 10. A held long part keeps clear of the figure (DP-02)

Mistake: a staff with a lantern or a hook at its end is held at the same angle in every facing. In two facings its end stands right behind the head, so it seems to grow out of it; in two others the lantern covers the hand and the chest. The order was right: the fault is the overlap itself. A correct order is not enough: parts that should read apart need clear space between them in every facing and frame. Fix: for each facing, turn the held part in the fist so that its end is carried as far as possible to the side on screen, clear of the figure, choosing among a few turns (the unturned one wins a tie, so a facing that is already clear does not change). Look at all 8 facings.

<!-- docs:allow-long -->
```ts
import { Camera, Frame3, Round, Stage, Tube, vec3, type Placed, type VolumeStyle } from '@diorama/volume';
const facing = 0;
const cam = new Camera({ origin: { x: 64, y: 100 } });
const f = Frame3.facing(vec3(0, 0, 0), facing);
const stage = new Stage(cam);
const grip = { x: 8, y: 18.5 };
const endAt = (turn: number) => f.at(grip.x - 16 * Math.sin(turn), grip.y + 16 * Math.cos(turn), 70);
const aside = (turn: number) => Math.abs(cam.project(endAt(turn)).x - cam.project(f.at(0, 0, 0)).x) + (turn === 0 ? 6 : 0);
const turn = [0, -0.94, 0.94].reduce((best, t) => (aside(t) > aside(best) ? t : best));
const wood: VolumeStyle = { ramp: { lit: '#a86', base: '#753', dark: '#421' } };
const o = stage.object();
const trunk = Round.ellipsoid(f.moved(0, 0, 20), 13, 15, 20);
o.add(trunk, { ramp: { lit: '#99a', base: '#667', dark: '#334' } });
o.add(Round.ellipsoid(f.moved(0, 0, 46), 10, 10, 10), { ramp: { lit: '#eb9', base: '#b87', dark: '#764' } }, { on: trunk });
const parts: [Placed, VolumeStyle][] = [
  [new Tube([f.at(grip.x, grip.y, -2), f.at(grip.x, grip.y, 70)], 2.4), wood],
  [new Tube([f.at(grip.x, grip.y, 70), endAt(turn)], 2.4), wood],
  [Round.ellipsoid(f.moved(grip.x - 16 * Math.sin(turn), grip.y + 16 * Math.cos(turn), 62), 5, 5, 6), { ramp: { lit: '#fd8', base: '#ea3', dark: '#a60' } }],
];
for (const [part, style] of parts) {
  const side = part.depth(cam) > trunk.depth(cam) ? 100 : -100;
  o.add(part, style, { bias: trunk.depth(cam) + side - part.depth(cam) });
}
stage.draw(ctx);
```
