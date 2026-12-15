import { cellOf } from '@/lib/atlas';
import { currentFrame, restingClip, type Actor } from '@/lib/playground/actor';
import type { Effect } from '@/lib/playground/effects';
import type { Clip } from '@/lib/playground/library';
import { CHECKER, type Room, type Stage } from '@/lib/playground/stage';
import type { World } from '@/lib/scenery/background';
import { frameOfFx, type EffectSheet, type Fx } from '@/lib/playground/vfx';
import type { Live, Standing } from '@/lib/scenery/living';
import { drawNavigation } from '@/lib/scenery/nav-draw';

export interface SceneOptions {
  /** Screen px per actor unit: the zoom chosen, or the one "Fit" worked out. */
  zoom: number;
  shadow: boolean;
  anchor: boolean;
  bounds: boolean;
  sockets: boolean;
  /** The HUD names the base clip's strides (`step:<leg>`) too; off, its event is the last one that is not a stride. */
  stepEvents: boolean;
  /** Time scale of the whole scene: 1 is real time, lower values slow it down to read frames and events, 0 freezes it. */
  speed: number;
  /** A saved scenery scene the actors live in (its ground behind them, its walls and props sorted in among them), or null. */
  world: World | null;
  /** Draws where characters can go (the scene's navigation) over everything. */
  navigation: boolean;
  /** The project's visual effects by id: what characters cue on their clips' events. */
  effects: Map<string, EffectSheet>;
}

export const AMBER = '#f2a93b';
/** A pixel counts as part of a sprite when it is at least this opaque. */
export const SOLID_ALPHA = 16;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const solidCache = new Map<string, Box>();
let scan: CanvasRenderingContext2D | null = null;

/** The smallest box, in frame pixels, that holds every solid pixel of a frame. Cached: frames do not change. */
function solidBounds(image: HTMLImageElement, rect: { x: number; y: number; width: number; height: number }): Box {
  const key = `${image.src}|${rect.x},${rect.y},${rect.width},${rect.height}`;
  const cached = solidCache.get(key);
  if (cached) return cached;
  scan ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  let box: Box = { left: 0, top: 0, right: rect.width, bottom: rect.height };
  if (scan) {
    scan.canvas.width = rect.width;
    scan.canvas.height = rect.height;
    scan.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
    const { data } = scan.getImageData(0, 0, rect.width, rect.height);
    const found: Box = { left: rect.width, top: rect.height, right: 0, bottom: 0 };
    // Every other pixel is enough for a box, and four times cheaper across all frames of a character.
    for (let y = 0; y < rect.height; y += 2) {
      for (let x = 0; x < rect.width; x += 2) {
        if (data[(y * rect.width + x) * 4 + 3] < SOLID_ALPHA) continue;
        found.left = Math.min(found.left, x);
        found.right = Math.max(found.right, x + 2);
        found.top = Math.min(found.top, y);
        found.bottom = Math.max(found.bottom, y + 2);
      }
    }
    if (found.right > found.left && found.bottom > found.top) box = found;
  }
  solidCache.set(key, box);
  return box;
}

const unions = new WeakMap<Clip[], Box>();

/** Everything these clips can cover, relative to the anchor: the union of the solid pixels of every frame and direction. Null until all their sheets are loaded, so a partial box is never kept. */
function unionOf(clips: Clip[], images: Map<string, HTMLImageElement>): Box | null {
  const cached = unions.get(clips);
  if (cached) return cached;
  if (clips.some((clip) => !images.has(clip.asset.url))) return null;
  const union: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const clip of clips) {
    const image = images.get(clip.asset.url)!;
    const rows = Math.max(1, clip.atlas.meta.directions?.length ?? 1);
    for (let row = 0; row < rows; row++) {
      for (const rect of clip.rects(row)) {
        const { ox, oy, cellW, cellH } = cellOf(rect);
        const pivot = clip.atlas.meta.pivot ?? { x: cellW / 2, y: cellH };
        const box = solidBounds(image, rect);
        union.left = Math.min(union.left, ox + box.left - pivot.x);
        union.top = Math.min(union.top, oy + box.top - pivot.y);
        union.right = Math.max(union.right, ox + box.right - pivot.x);
        union.bottom = Math.max(union.bottom, oy + box.bottom - pivot.y);
      }
    }
  }
  unions.set(clips, union);
  return union;
}

/** A clip alone as a list, the same list every time: what its box is kept by. */
const alone = new WeakMap<Clip, Clip[]>();
const only = (clip: Clip) => alone.get(clip) ?? alone.set(clip, [clip]).get(clip)!;

/** Everything an actor can ever cover, relative to its anchor, whatever it plays. Null until all of its sheets are loaded. */
export const stableBox = (actor: Actor, images: Map<string, HTMLImageElement>): Box | null => unionOf(actor.character?.clips ?? only(actor.clip), images);

/** What an actor covers standing: the box of its idle (a sprite's, of its clip), or its cell until that sheet is loaded. */
export function standingBox(actor: Actor, images: Map<string, HTMLImageElement>): Box {
  const clip = actor.character ? restingClip(actor.character) : actor.clip;
  const box = unionOf(only(clip), images);
  if (box) return box;
  const { left, top, width, height } = currentFrame(actor).cell;
  return { left, top, right: left + width, bottom: top + height };
}

/** The room a standing body takes round its feet. */
export function roomOf(actor: Actor, images: Map<string, HTMLImageElement>): Room {
  const box = standingBox(actor, images);
  return { left: Math.max(0, -box.left), right: Math.max(0, box.right), top: Math.max(0, -box.top) };
}

let probe: CanvasRenderingContext2D | null = null;

/** Alpha of one pixel of a sheet. */
function alphaAt(image: HTMLImageElement, x: number, y: number): number {
  probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!probe) return 255;
  probe.clearRect(0, 0, 1, 1);
  probe.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
  return probe.getImageData(0, 0, 1, 1).data[3];
}

/** The nearest actor under a world point whose pixel there is solid, so clicking the empty corners of a frame misses. */
export function pick(actors: Actor[], images: Map<string, HTMLImageElement>, x: number, y: number): Actor | undefined {
  for (const actor of [...actors].sort((a, b) => b.y - a.y)) {
    const { clip, rect, left, top } = currentFrame(actor);
    const lx = x - (actor.x + left);
    const ly = y - (actor.y + top);
    if (lx < 0 || ly < 0 || lx >= rect.width || ly >= rect.height) continue;
    const image = images.get(clip.asset.url);
    if (image && alphaAt(image, rect.x + Math.floor(lx), rect.y + Math.floor(ly)) >= SOLID_ALPHA) return actor;
  }
  return undefined;
}

/**
 * The checker floor under everything, drawn for the part of it the camera (`cam`, screen px) shows. The plain floor ends at a
 * line, with nothing past it; round a scene the checker goes on.
 */
export function drawGround(ctx: CanvasRenderingContext2D, stage: Stage, view: { width: number; height: number }, cam: { x: number; y: number }, zoom: number) {
  const css = getComputedStyle(ctx.canvas);
  const [a, b, edge] = [css.getPropertyValue('--checker-a') || '#111', css.getPropertyValue('--checker-b') || '#181818', css.getPropertyValue('--border') || '#333'];
  const cell = CHECKER * zoom;
  const floor = stage.open ? { left: 0, top: 0, right: stage.width * zoom, bottom: stage.height * zoom } : { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
  const left = Math.max(cam.x, floor.left);
  const top = Math.max(cam.y, floor.top);
  const right = Math.min(cam.x + view.width, floor.right);
  const bottom = Math.min(cam.y + view.height, floor.bottom);
  ctx.clearRect(cam.x, cam.y, view.width, view.height);
  ctx.fillStyle = a;
  ctx.fillRect(left, top, right - left, bottom - top);
  ctx.fillStyle = b;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();
  for (let y = Math.floor(top / cell); y * cell < bottom; y++) {
    const first = Math.floor(left / cell);
    for (let x = first + Math.abs((first + y) % 2); x * cell < right; x += 2) ctx.fillRect(x * cell, y * cell, cell, cell);
  }
  ctx.restore();
  if (!stage.open) return;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, floor.right, floor.bottom);
}

/** The scene's ground (floors and decals): never in front of a character. */
export function drawWorldGround(ctx: CanvasRenderingContext2D, world: World, at: { x: number; y: number }, zoom: number) {
  ctx.drawImage(world.background, Math.round(at.x * zoom), Math.round(at.y * zoom), world.width * zoom, world.height * zoom);
}

/** One wall, fence, door or prop of the scene at its frame now (resting, or a clip's), where its pivot lies. */
export function drawStanding(ctx: CanvasRenderingContext2D, world: World, live: Live, standing: Standing, time: number, at: { x: number; y: number }, zoom: number) {
  const item = world.living.drawnItem(live, standing, time);
  const frame = world.renderer.frame(item, live.scene.materials);
  const left = Math.round(standing.screen.x * world.scale - frame.x);
  const top = Math.round(standing.screen.y * world.scale - frame.y);
  ctx.drawImage(frame.image as CanvasImageSource, Math.round((at.x + left) * zoom), Math.round((at.y + top) * zoom), frame.image.width * zoom, frame.image.height * zoom);
}

/** The navigation drawn once per version of it (a door opening makes a new one), over the scene. */
const navLayers = new WeakMap<object, HTMLCanvasElement>();
export function drawNavLayer(ctx: CanvasRenderingContext2D, world: World, live: Live, at: { x: number; y: number }, zoom: number) {
  let layer = navLayers.get(live.nav);
  if (!layer) {
    layer = document.createElement('canvas');
    layer.width = world.width;
    layer.height = world.height;
    const g = layer.getContext('2d');
    if (g) {
      g.scale(world.scale, world.scale);
      drawNavigation(g, live.nav, world.geo, 1 / world.scale);
    }
    navLayers.set(live.nav, layer);
  }
  ctx.drawImage(layer, Math.round(at.x * zoom), Math.round(at.y * zoom), world.width * zoom, world.height * zoom);
}

export function drawActor(
  ctx: CanvasRenderingContext2D,
  actor: Actor,
  images: Map<string, HTMLImageElement>,
  opts: SceneOptions,
  isPlayer: boolean,
  isSelected: boolean,
  /** Where the view starts on the floor (screen px): the label stays inside it. */
  viewTop: number,
) {
  const { clip, rect, pivot, row, index, cell, ...at } = currentFrame(actor);
  const image = images.get(clip.asset.url);
  if (!image) return;
  const z = opts.zoom;
  const cellLeft = Math.round(actor.x * z - pivot.x * z);
  const cellTop = Math.round(actor.y * z - pivot.y * z);
  const left = cellLeft + Math.round((at.left - cell.left) * z);
  const top = cellTop + Math.round((at.top - cell.top) * z);

  if (opts.shadow) {
    ctx.fillStyle = 'rgb(0 0 0 / 0.35)';
    ctx.beginPath();
    ctx.ellipse(actor.x * z, actor.y * z, cell.width * 0.16 * z, cell.width * 0.06 * z, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (isSelected) {
    // A crisp outline around the opaque pixels, plus a ring on the ground at the anchor.
    ctx.filter = `drop-shadow(${z}px 0 0 ${AMBER}) drop-shadow(-${z}px 0 0 ${AMBER}) drop-shadow(0 ${z}px 0 ${AMBER}) drop-shadow(0 -${z}px 0 ${AMBER})`;
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height, left, top, rect.width * z, rect.height * z);
    ctx.filter = 'none';
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(actor.x * z, actor.y * z, cell.width * 0.2 * z, cell.width * 0.075 * z, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height, left, top, rect.width * z, rect.height * z);
  if (opts.bounds) {
    ctx.strokeStyle = 'rgb(255 255 255 / 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(cellLeft + 0.5, cellTop + 0.5, cell.width * z, cell.height * z);
  }
  if (opts.anchor) {
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(actor.x * z - 6, actor.y * z);
    ctx.lineTo(actor.x * z + 6, actor.y * z);
    ctx.moveTo(actor.x * z, actor.y * z - 6);
    ctx.lineTo(actor.x * z, actor.y * z + 6);
    ctx.stroke();
  }
  if (opts.sockets) drawSockets(ctx, clip, row, { left: cellLeft, top: cellTop }, z, index);
  if (isPlayer || isSelected) {
    ctx.fillStyle = 'rgb(255 255 255 / 0.9)';
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${clip.key} · ${clip.atlas.meta.directions?.[row] ?? 'S'}`, actor.x * z, Math.max(viewTop + 14, (actor.y + standingBox(actor, images).top) * z - 8));
    ctx.textAlign = 'left';
  }
}

/** Debug markers on the sockets of the frame being shown: filled when the effect would draw in front of the body. */
function drawSockets(ctx: CanvasRenderingContext2D, clip: Clip, row: number, origin: { left: number; top: number }, z: number, frame: number) {
  const sockets = clip.atlas.meta.data?.sockets;
  if (!sockets) return;
  const directions = clip.atlas.meta.directions ?? [];
  const key = directions.length > 1 ? `${directions[row]}_${frame}` : `frame_${frame}`;
  const scale = clip.atlas.meta.scale ?? 1;
  const points = sockets.frames[key] ?? [];
  ctx.font = '10px ui-monospace, monospace';
  points.forEach(([x, y, d], i) => {
    const px = origin.left + x * scale * z;
    const py = origin.top + y * scale * z;
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, Math.PI * 2);
    ctx.fillStyle = d > 0 ? AMBER : 'rgb(255 255 255 / 0.35)';
    ctx.fill();
    ctx.strokeStyle = 'rgb(0 0 0 / 0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgb(255 255 255 / 0.85)';
    ctx.fillText(sockets.names[i] ?? '', px + 5, py - 4);
  });
}

/** Effects behind the body are drawn before the actors, the rest after them. */
export function drawEffects(ctx: CanvasRenderingContext2D, effects: Effect[], z: number, pass: 'under' | 'over') {
  for (const effect of effects) {
    const t = effect.age / effect.life;
    if (effect.type === 'projectile') {
      // The first moments of a projectile born behind the body stay under it.
      const under = effect.behind && effect.age < 0.15;
      if ((pass === 'under') !== under) continue;
      ctx.fillStyle = AMBER;
      ctx.globalAlpha = 1 - t * 0.5;
      ctx.beginPath();
      ctx.arc(effect.x * z, effect.y * z, 6 * Math.min(z, 3), 0, Math.PI * 2);
      ctx.fill();
      // A short trail behind it shows which way it is going.
      for (const [back, radius, alpha] of [[0.04, 4.5, 0.45], [0.08, 3, 0.3], [0.12, 2, 0.2]]) {
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc((effect.x - effect.vx * back) * z, (effect.y - effect.vy * back) * z, radius * Math.min(z, 3), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (pass === 'over') {
      ctx.strokeStyle = effect.tone === 'hit' ? AMBER : effect.tone === 'cast' ? 'rgb(150 200 255 / 0.9)' : 'rgb(255 255 255 / 0.5)';
      ctx.globalAlpha = 1 - t;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(effect.x * z, effect.y * z, effect.radius * t * z + 4, (effect.radius * t * z + 4) * (effect.tone === 'land' ? 0.4 : 1), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

/** One playing visual effect at its frame, its origin (the sheet's pivot) on the point it is at. */
export function drawFx(ctx: CanvasRenderingContext2D, fx: Fx, images: Map<string, HTMLImageElement>, zoom: number) {
  const image = images.get(fx.sheet.asset.url);
  const rect = fx.sheet.rects(fx.row)[frameOfFx(fx)];
  if (!image || !rect) return;
  const { pivot } = fx.sheet;
  ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height, Math.round((fx.x - pivot.x) * zoom), Math.round((fx.y - pivot.y) * zoom), rect.width * zoom, rect.height * zoom);
}
