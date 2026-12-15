import type { Vec2 } from '@diorama/runtime';

/**
 * The floor the playground's actors live on, and the camera that looks at it. The floor has its own size, so where an actor
 * stands never depends on the window or the zoom: these only change what the camera shows. Positions on it are actor units
 * (exported pixels); the camera works in screen pixels.
 */
export interface Stage {
  width: number;
  height: number;
  /** The plain floor, with no scene on it: bodies stay whole inside its edges. A scene's own walls and floor hold them instead. */
  open: boolean;
}

/** What a body covers round its feet (actor units). */
export interface Room {
  left: number;
  right: number;
  top: number;
}

export const NO_ROOM: Room = { left: 0, right: 0, top: 0 };

/** One square of the floor's checker (actor units). */
export const CHECKER = 32;

/** The floor with no scene: a whole number of checker squares, wide enough to run and dash across. */
const OPEN_FLOOR: Stage = { width: CHECKER * 60, height: CHECKER * 40, open: true };

/** How far past the plain floor's edge the camera goes (actor units), so the edge is seen. */
const EDGE_VIEW = 48;

export const stageOf = (world: { width: number; height: number } | null): Stage => (world ? { width: world.width, height: world.height, open: false } : OPEN_FLOOR);

const between = (n: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), n));

/** A point of the floor with room for the body standing on it: the nearest one to `at`. */
export function onStage(stage: Stage, at: Vec2, room: Room): Vec2 {
  const { left, right, top } = stage.open ? room : NO_ROOM;
  return { x: between(at.x, left, stage.width - right), y: between(at.y, top, stage.height) };
}

/**
 * Where the top-left corner of the view lies on the floor, in whole screen pixels, so that everything drawn stays on one pixel
 * grid. The camera has `focus` (actor units), the middle of the body, in the middle of the view and stops at the floor's edges; a
 * floor smaller than the view is centred in it. Either way it gives as much as it takes to show the whole body (`room` round its
 * feet): the head of one that stands at the top of a scene is not cut off.
 */
export function cameraAt(stage: Stage, view: { width: number; height: number }, zoom: number, focus: Vec2, room: Room): Vec2 {
  const pad = stage.open ? EDGE_VIEW : 0;
  const axis = (size: number, seen: number, at: number, before: number, after: number) => {
    const still = size * zoom <= seen;
    const corner = still ? Math.round((size * zoom - seen) / 2) : between(Math.round(at * zoom) - Math.floor(seen / 2), Math.round(-pad * zoom), Math.round((size + pad) * zoom) - seen);
    const [first, last] = [Math.floor((at - before) * zoom), Math.ceil((at + after) * zoom) - seen];
    // A body larger than the view stays in the middle of it.
    return last > first ? Math.round(at * zoom) - Math.floor(seen / 2) : between(corner, last, first);
  };
  return { x: axis(stage.width, view.width, focus.x, room.left, room.right), y: axis(stage.height, view.height, focus.y, room.top / 2, room.top / 2) };
}

/** How fast the camera catches up after a jump (another character taken, a drag let go), per second. */
const CATCH_UP = 9;

/** The way the camera still has to go after `dt` seconds: walking is followed exactly, only jumps are eased. */
export function settleDrift(drift: Vec2, dt: number): Vec2 {
  const left = Math.exp(-CATCH_UP * dt);
  const next = { x: drift.x * left, y: drift.y * left };
  return Math.hypot(next.x, next.y) < 0.5 ? { x: 0, y: 0 } : next;
}
