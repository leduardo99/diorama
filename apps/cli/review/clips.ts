/**
 * The clips of a sheet, read from its atlas whatever its direction: the review images need to know which columns of a strip are one motion and
 * whether it loops, and every role says it in its own place. `meta.animations` names the columns each clip plays; the loop flag is `data.loop` (a
 * character's clip sheet), `data.clip.loop` (a clip sheet of living scenery) or `data.effect.loop` (an effect). The atlas has been read through the
 * schema when the exporter wrote it; it is read here defensively all the same, because the command also looks at a sheet whose data is the game's own.
 */

/** A clip of a sheet: its name ('' when the sheet does not name it), the columns of the strip it plays in order, and whether it loops. */
export interface ClipView {
  name: string;
  /** The columns it plays, a hold (the same column written again) counted once: one entry for each distinct frame in turn. */
  columns: number[];
  loop: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const isColumn = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** The loop flag a sheet's data declares, or false when it declares none. */
function loopOf(data: Record<string, unknown> | undefined): boolean {
  if (!data) return false;
  if (typeof data.loop === 'boolean') return data.loop;
  if (isRecord(data.clip) && typeof data.clip.loop === 'boolean') return data.clip.loop;
  if (isRecord(data.effect) && typeof data.effect.loop === 'boolean') return data.effect.loop;
  return false;
}

/**
 * The clips of an atlas. `columns` is how many columns the sheet's cells have, for a clip that names no columns of its own: such a clip plays them all.
 * A sheet that declares no clip at all (a still prop) gives none, and the command then uses its whole row as one clip that does not loop.
 */
export function clipsOfAtlas(atlas: unknown, columns: number): ClipView[] {
  const meta = isRecord(atlas) && isRecord(atlas.meta) ? atlas.meta : undefined;
  const data = meta && isRecord(meta.data) ? meta.data : isRecord(atlas) && isRecord(atlas.data) ? atlas.data : undefined;
  const loop = loopOf(data);
  const animations = meta && isRecord(meta.animations) ? meta.animations : undefined;
  const everyColumn = Array.from({ length: Math.max(0, columns) }, (_, column) => column);

  if (animations) {
    const clips: ClipView[] = [];
    for (const [name, played] of Object.entries(animations)) {
      if (!Array.isArray(played)) continue;
      const own: number[] = [];
      for (const column of played) if (isColumn(column) && own[own.length - 1] !== column) own.push(column);
      if (own.length > 0) clips.push({ name, columns: own, loop });
    }
    if (clips.length > 0) return clips;
  }

  // A clip sheet that names its clip but not its columns (living scenery), or an effect that only says whether it loops: one clip over the whole strip.
  const clip = data?.clip;
  if (typeof clip === 'string') return [{ name: clip, columns: everyColumn, loop }];
  if (isRecord(clip) && typeof clip.name === 'string') return [{ name: clip.name, columns: everyColumn, loop }];
  if (isRecord(data?.effect)) return [{ name: '', columns: everyColumn, loop }];
  return [];
}
