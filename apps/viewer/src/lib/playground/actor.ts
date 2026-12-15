import { advance as advanceActor, createActor, frameIndex, play, press, reset as resetActor, shown, shownFrame, steer, takeEvents, toFloor, type ClipEvent as RuntimeClipEvent, type Floor, type LastEvent } from '@diorama/runtime';
import type { Character, Clip, Library } from './library';
import type { Room } from './stage';
import { floorAt, inView, viewOf, viewOfActor, viewPointOf, type Actor, type AssetRef } from './view';

/**
 * The playground's characters: the runtime's clip player (`@diorama/runtime`: priority, cancel, hold, events, root motion,
 * steering at `groundSpeed`), placed in the view. Positions here are actor units (exported pixels of the view); the
 * runtime moves actors on the floor, and the view keeps them inside its stage (`stage.ts`) and the scene's walls.
 */

export { facingOf, type Input } from '@diorama/runtime';
export type { Actor };

/**
 * The frame an actor shows now and where it goes round its feet (exported px): the whole cell's corner (`cell`) and the corner
 * of the rectangle to draw (`left`, `top`). In a packed sheet the rectangle is the frame without its empty margins, which lies
 * at `ox`, `oy` in the cell; the feet (the pivot) are measured in the cell either way.
 */
export function currentFrame(actor: Actor) {
  const now = shownFrame(actor);
  const { frame, pivot } = now;
  return { ...now, left: frame.ox - pivot.x, top: frame.oy - pivot.y, cell: { left: -pivot.x, top: -pivot.y, width: frame.cellW, height: frame.cellH } };
}

export type ClipEvent = Omit<RuntimeClipEvent<AssetRef>, 'actor'> & { actor: Actor };

export type Emit = (event: ClipEvent) => void;

/** The least room (exported px) kept between the anchor and the side edges of the floor. */
const EDGE = 60;
/** Room kept between the anchor and the floor's edges: what a cell of the clip sticks out of its anchor, at most a third of the floor. */
export function cellRoom(clip: Clip, bounds: Pick<Bounds, 'width' | 'height'>): Room {
  const { frameWidth = 0, frameHeight = 0, pivot } = clip.atlas.meta;
  const anchor = pivot?.x ?? frameWidth / 2;
  const cap = bounds.width / 3;
  return { left: Math.min(Math.max(EDGE, anchor), cap), right: Math.min(Math.max(EDGE, frameWidth - anchor), cap), top: Math.min(pivot?.y ?? frameHeight, bounds.height / 3) };
}

export interface Bounds {
  width: number;
  height: number;
  /** What the body covers round its feet, kept inside the edges; by default the clip's cell (`cellRoom`). */
  room?: Room;
  /** What the floor allows of a step from one point to another (a scene's walls and closed doors) for a body of `radius` world units: the point it ends at. */
  constrain?: (from: { x: number; y: number }, to: { x: number; y: number }, radius?: number) => { x: number; y: number };
}

const NO_BOUNDS: Bounds = { width: Infinity, height: Infinity };

/**
 * The view as the runtime's floor: a move keeps the body's room inside the floor's edges and goes as far as the scene lets it. The view draws each sheet at its own export scale, so a clip moves its
 * sprite by its own `meta.scale` (`groundSpeed × meta.scale` px per second, root motion likewise), across the view and,
 * shrunk by the camera's tilt, in depth.
 */
function viewFloor(actor: Actor, bounds: Bounds): Floor {
  const view = viewOfActor(actor);
  return {
    move: (from, delta, radius, clip) => {
      const at = viewPointOf(view, from);
      const ahead = { x: at.x + delta.x * view.kx * clip.scale, y: at.y + delta.y * view.ky * clip.scale };
      const { left, right, top } = bounds.room ?? cellRoom(clip as Clip, bounds);
      const to = { x: Math.max(left, Math.min(bounds.width - right, ahead.x)), y: Math.max(top, Math.min(bounds.height, ahead.y)) };
      return floorAt(view, bounds.constrain ? bounds.constrain(at, to, radius) : to);
    },
  };
}

/** A stride of the looping base clip (`step:<leg>`): it fires on every step, so the HUD names strides only when asked. */
export const isStep = (name: string) => name === 'step' || name.startsWith('step:');

/** The last event each actor fired that is not a stride: what the HUD shows while strides are hidden. */
const lastNotStep = new WeakMap<Actor, LastEvent>();

const emitAll = (events: RuntimeClipEvent<AssetRef>[], emit: Emit) => {
  for (const event of events) {
    // Each event is seen, not only the runtime's last one: a call that fires a hit and then a stride keeps the hit. `start` and
    // `end` are not events of the sheet (the runtime never makes them its `lastEvent`), so the HUD leaves them out too.
    if (!isStep(event.name) && event.name !== 'start' && event.name !== 'end') lastNotStep.set(event.actor as Actor, { name: event.name, clip: event.clip.key, frame: event.frame });
    emit(event as ClipEvent);
  }
};

/** A character (or a sprite, without one) standing at a point of the view, showing `clip`. */
export function newActor(id: number, clip: Clip, x: number, y: number, character: Character | null = null, row = 0): Actor {
  return inView(createActor(character ?? clip, toFloor(viewOf(character, clip.scale), { x, y }), { id, clip, row }), { x, y });
}

/** The clip a character stands in: its idle, else the first thing it has. */
export const restingClip = (character: Character): Clip => character.idle ?? character.locomotion[0] ?? character.actions[0] ?? character.clips[0];

/**
 * Gives an actor what the library holds of it now. A character's sheets arrive one by one, and come again after an export: an
 * actor made before that would keep the clips of then (a character whose first sheet was its hit would only ever play it).
 * One that stood in for lack of an idle goes to its idle once that arrives; any other keeps its clip, its place and its time.
 */
export function refreshActor(actor: Actor, library: Pick<Library, 'characters' | 'sprites'>) {
  const was = actor.character;
  if (!was) {
    const path = actor.clip.asset.subpath;
    actor.clip = library.sprites.find((sprite) => sprite.id === path)?.clip ?? actor.clip;
    return;
  }
  const now = library.characters.find((c) => c.id === was.id);
  if (!now || now === was) return;
  const again = (clip: Clip) => now.clips.find((c) => c.key === clip.key);
  actor.character = now;
  actor.clip = (was.idle === null && now.idle) || again(actor.clip) || restingClip(now);
  if (actor.stance) actor.stance = again(actor.stance) ?? null;
  if (actor.act) actor.act.clip = again(actor.act.clip) ?? actor.act.clip;
  if (actor.queued) actor.queued.clip = again(actor.queued.clip) ?? actor.queued.clip;
}

/** Back to idle (the runtime's `reset`), forgetting the events the HUD shows, strides or not. */
export function reset(actor: Actor) {
  resetActor(actor);
  lastNotStep.delete(actor);
}

/** Starts an action if priority and cancel let it; its `start` and first-frame events are emitted at once. */
export function startClip(actor: Actor, clip: Clip | null | undefined, emit: Emit): boolean {
  if (!play(actor, clip)) return false;
  emitAll(takeEvents(actor), emit);
  return true;
}

/**
 * Asks for an action the way a button does: the actor's next step starts it, or keeps it for a moment and starts it as soon as
 * priority and cancel let it (the runtime's `press`, which a game plays by too).
 */
export const pressClip = (actor: Actor, clip: Clip | null | undefined): boolean => press(actor, clip);

/** Moves the clocks forward: events, root motion, and the end of an action (back to idle, or frozen when it holds). */
export function advance(actor: Actor, dt: number, emit: Emit = () => {}, bounds: Bounds = NO_BOUNDS) {
  emitAll(advanceActor(actor, dt, viewFloor(actor, bounds)), emit);
}

/** Moves the player at exactly the speed its clip was authored for, so the feet do not slide. */
export function stepPlayer(actor: Actor, input: { dx: number; dy: number; run: boolean }, dt: number, bounds: Bounds, emit: Emit) {
  emitAll(steer(actor, input, dt, viewFloor(actor, bounds)), emit);
}

export interface HudInfo {
  /** The character's label ("Ossuary Guard"), the name every surface shows; a sprite's clip key. */
  character: string;
  clip: string;
  kind: string;
  state: 'idle' | 'moving' | 'action' | 'hold';
  frame: number;
  frames: number;
  /** The direction row being shown (S, SE, W...). */
  direction: string;
  /** The last event it fired, as `name · clip f3`; a stride only when asked. */
  event: string | null;
  /** A scene stands behind the actors. */
  world: boolean;
  /** The last thing a piece of the scene did (a door's `open`), as `name · piece f3`; null with no scene or before any. */
  scene: string | null;
  /** What the E key does from where the character stands ("Abrir porta"); null when there is nothing in reach. */
  use: string | null;
}

/** What the HUD shows of an actor; with `stepEvents` off, its event is the last one that is not a stride. */
export function hudOf(actor: Actor, moving: boolean, stepEvents: boolean): Omit<HudInfo, 'world' | 'scene' | 'use'> {
  const { clip, row, time, loops } = shown(actor);
  const state = actor.held ? 'hold' : actor.act ? 'action' : moving ? 'moving' : 'idle';
  const last = stepEvents ? actor.lastEvent : (lastNotStep.get(actor) ?? null);
  return {
    character: actor.character?.label ?? clip.key,
    clip: clip.key,
    kind: clip.kind,
    state,
    frame: frameIndex(clip, time, loops),
    direction: clip.atlas.meta.directions?.[row] ?? 'S',
    frames: clip.frameCount,
    event: last ? `${last.name} · ${last.clip} f${last.frame}` : null,
  };
}
