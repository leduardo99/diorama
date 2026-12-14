import { defineClip, humanoid, mannequin32, definePixelCharacter, type Drive, type PixelCharacterClip } from '@diorama/rig';
import lock from '../../../style.lock.json' with { type: 'json' };

/** A humanoid whose 80 units come to 32 px from the feet to the top of the head, through the camera at 45 degrees (80 x 0.47 x cos 45 x 1.2). */
export const skeleton = humanoid(0.47);

/** One pixel down, in the units of the skeleton: how far the chest sinks when the figure breathes out. */
const SINK = 1.2;

/**
 * The idle: two key poses, the figure standing and the figure with its chest, head and arms one pixel lower, the way a pixel idle is
 * drawn. The legs and the feet do not move, so the limbs keep their length from frame to frame.
 */
const idle = defineClip({
  name: 'idle',
  seconds: 1.25,
  loop: true,
  kind: 'idle',
  drive(t): Drive {
    const down = SINK * (0.5 - 0.5 * Math.cos(2 * Math.PI * t));
    return {
      trunk: { chest: [0, 0, -down], neck: [0, 0, -down], head: [0, 0, -down] },
      arms: { armL: { swing: 0.04, out: 0.14, flex: 0.1 }, armR: { swing: 0.04, out: 0.14, flex: 0.1 } },
    };
  },
});

/** The idle as a clip of the sheet: 2 frames, the standing one held for 3 ticks, at 4 ticks a second. */
export const IDLE: PixelCharacterClip = { clip: idle, frames: 2, holds: [3, 2], fps: 4 };

/** The figure: the 32 px mannequin on the humanoid, facing the camera, in a 40 x 40 cell with its feet on row 36. */
export function figure(clips: Record<string, PixelCharacterClip>) {
  return definePixelCharacter({ lock, skeleton, parts: mannequin32(), clips, width: 40, height: 40, pivot: { x: 20, y: 36 } });
}
