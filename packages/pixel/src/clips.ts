/**
 * The clip model of a pixel asset (D-14, D-19): how a prop or an effect animates, frame by frame, on the clock the other assets use
 * (`t = frame / frames`, whole frames, whole pixels). A sheet lays its cells out in one strip: the still states first, in the order they
 * are declared, then the frames of each clip, in the order they are declared. The atlas says which cells belong to which name
 * (`meta.animations`), and a hold (a frame that stays longer) is the same index written again, so a player needs nothing new.
 *
 * - A clip is `{ frames, loop?, fps?, holds?, offsets?, events?, from?, to? }`. `holds[i]` is how many ticks frame `i` stays (at least 1).
 *   `offsets[i]` is the whole-pixel shift `{ x, y }` of frame `i`, which the asset applies to the finished cell: it is how a drawing
 *   declares motion that is a translation, so the checks can tell it from a frame that jumps by mistake (AN-03).
 * - A still state is a name and a drawing; a transition is a clip with `from` and `to`, two states, whose first frame is the `from` still
 *   and whose last frame is the `to` still (AN-02).
 * - What a game reads of a clip (`frames`, `fps`, `loop`, `from`, `to`, `events`) is written to `meta.data.clips` in the shape the scenery
 *   pieces use. The states are `meta.data.states`, and the offsets `meta.data.offsets`, by clip name.
 */

/** A whole-pixel shift of one frame. */
export interface PixelOffset {
  x: number;
  y: number;
}

/** A named moment of a clip, on a frame of the clip (0-based): the shape the atlas uses for events. */
export interface PixelClipEvent {
  frame: number;
  name: string;
}

/** What a clip is declared with. */
export interface PixelClipInput {
  /** How many frames the clip draws, a whole number from 1. */
  frames: number;
  /** The clip repeats from its last frame back to its first (AN-01 holds the last step back to the biggest step inside the clip). Default false. */
  loop?: boolean;
  /** The playback speed of this clip, in frames per second; defaults to the asset's. */
  fps?: number;
  /** How many ticks each frame stays, one whole number from 1 for each frame: `[2, 1, 1, 2]` shows the first and last frame twice as long. */
  holds?: readonly number[];
  /** The whole-pixel shift of each frame, one for each frame, from the drawing as the clip draws it. Default none. */
  offsets?: readonly PixelOffset[];
  /** Named moments of the clip, each on one of its frames. */
  events?: readonly PixelClipEvent[];
  /** A transition: the still state the first frame of the clip is. */
  from?: string;
  /** A transition: the still state the last frame of the clip is. */
  to?: string;
}

/** What `render` is told when it draws a frame of a clip: the clip, the frame of it and the fraction of it (`frame / frames`). */
export interface PixelClipFrame {
  name: string;
  frame: number;
  frames: number;
  t: number;
}

/** What one cell of the sheet's strip is. */
export type PixelCellPlan = { kind: 'state'; name: string } | { kind: 'clip'; name: string; frame: number };

/** The strip of a sheet: what each cell is, and the cells each name covers (`animations`, holds written as repeated indices). */
export interface PixelClipLayout {
  cells: PixelCellPlan[];
  animations: Record<string, number[]>;
}

const own = <T extends object>(object: T, key: string): boolean => Object.hasOwn(object, key);

function whole(where: string, field: string, value: unknown, min: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) throw new Error(`pixel: ${where}: ${field} must be a whole number of ${min} or more, got ${String(value)}`);
  return value;
}

/**
 * Checks the clips and the names of the states, and lays the strip out. An Error names the clip and the field it is about, because the
 * declaration is written by an agent and read back as one message.
 */
export function layoutClips(clips: Readonly<Record<string, PixelClipInput>>, states: readonly string[]): PixelClipLayout {
  const cells: PixelCellPlan[] = [];
  const animations: Record<string, number[]> = {};
  for (const name of states) {
    if (own(animations, name)) throw new Error(`pixel: states: "${name}" is declared twice`);
    animations[name] = [cells.length];
    cells.push({ kind: 'state', name });
  }
  for (const [name, clip] of Object.entries(clips)) {
    const where = `clip "${name}"`;
    if (own(animations, name)) throw new Error(`pixel: ${where} has the name of ${states.includes(name) ? 'a still state' : 'another clip'}: a name is one state or one clip`);
    const frames = whole(where, 'frames', clip.frames, 1);
    if (clip.fps !== undefined && !(typeof clip.fps === 'number' && clip.fps > 0)) throw new Error(`pixel: ${where}: fps must be a number above 0, got ${String(clip.fps)}`);
    if (clip.loop !== undefined && typeof clip.loop !== 'boolean') throw new Error(`pixel: ${where}: loop is true or false, got ${String(clip.loop)}`);
    if (clip.holds !== undefined) {
      if (!Array.isArray(clip.holds) || clip.holds.length !== frames) throw new Error(`pixel: ${where}: holds has one whole number for each of the ${frames} frames, got ${Array.isArray(clip.holds) ? `${clip.holds.length}` : String(clip.holds)}`);
      clip.holds.forEach((hold, i) => whole(where, `holds[${i}]`, hold, 1));
    }
    if (clip.offsets !== undefined) {
      if (!Array.isArray(clip.offsets) || clip.offsets.length !== frames) throw new Error(`pixel: ${where}: offsets has one { x, y } for each of the ${frames} frames, got ${Array.isArray(clip.offsets) ? `${clip.offsets.length}` : String(clip.offsets)}`);
      clip.offsets.forEach((offset, i) => {
        if (!offset || typeof offset !== 'object') throw new Error(`pixel: ${where}: offsets[${i}] is { x, y } in whole pixels`);
        for (const axis of ['x', 'y'] as const) if (!Number.isInteger(offset[axis])) throw new Error(`pixel: ${where}: offsets[${i}].${axis} must be a whole number of pixels, got ${String(offset[axis])}`);
      });
    }
    for (const event of clip.events ?? []) {
      if (!event || typeof event.name !== 'string' || event.name === '') throw new Error(`pixel: ${where}: an event has a name`);
      whole(where, `event "${event.name}" frame`, event.frame, 0);
      if (event.frame >= frames) throw new Error(`pixel: ${where}: event "${event.name}" is on frame ${event.frame}, and the clip has frames 0 to ${frames - 1}`);
    }
    for (const end of ['from', 'to'] as const) {
      const state = clip[end];
      if (state !== undefined && !states.includes(state)) throw new Error(`pixel: ${where}: ${end} is "${state}", and the still states are ${states.map((s) => `"${s}"`).join(', ') || '(none)'}`);
    }
    if ((clip.from === undefined) !== (clip.to === undefined)) throw new Error(`pixel: ${where}: a transition has both from and to`);
    const list: number[] = [];
    for (let frame = 0; frame < frames; frame++) {
      const at = cells.length;
      cells.push({ kind: 'clip', name, frame });
      for (let tick = 0; tick < (clip.holds?.[frame] ?? 1); tick++) list.push(at);
    }
    animations[name] = list;
  }
  return { cells, animations };
}

/** The part of `meta.data` the clips write: the states, the clips as the scenery pieces write them, and the offsets by clip name. Empty when there is nothing to say. */
export function clipData(clips: Readonly<Record<string, PixelClipInput>>, states: readonly string[]): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (states.length > 0) data.states = [...states];
  const names = Object.keys(clips);
  if (names.length > 0) {
    data.clips = Object.fromEntries(
      names.map((name) => {
        const clip = clips[name];
        return [name, {
          frames: clip.frames,
          ...(clip.fps !== undefined ? { fps: clip.fps } : {}),
          loop: clip.loop === true,
          ...(clip.from !== undefined ? { from: clip.from, to: clip.to } : {}),
          ...(clip.events ? { events: clip.events.map((event) => ({ frame: event.frame, name: event.name })) } : {}),
        }];
      }),
    );
    const offsets = names.filter((name) => clips[name].offsets !== undefined);
    if (offsets.length > 0) data.offsets = Object.fromEntries(offsets.map((name) => [name, clips[name].offsets!.map((offset) => ({ x: offset.x, y: offset.y }))]));
  }
  return data;
}
