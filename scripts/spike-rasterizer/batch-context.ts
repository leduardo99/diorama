/**
 * The napi backend's 2D context with its path construction batched. The engine's path drawing makes millions of
 * `lineTo` calls on a character sheet, and each one is a call across N-API (about 6.6 million on the spider's walk, about half
 * of the sheet's time). This wrapper records `beginPath`, `moveTo`, `lineTo`, `bezierCurveTo`, `quadraticCurveTo` and
 * `closePath` as SVG path data in JS and hands the native context ONE `Path2D(d)` at `fill`, `stroke`, `clip` and `isPointInPath`.
 *
 * Mechanism (b) of the brief: the string holds the points in user space, and the native context transforms a `Path2D` at fill
 * time, while a point of the current path is transformed when it is added. The two agree while the transform stays the same, so
 * a change of it (`setTransform`, `transform`, `translate`, `scale`, `rotate`, `resetTransform`, `restore`) first replays
 * the pending segments into the native current path under the old transform, and so does every op that is not batched (`arc`,
 * `arcTo`, `ellipse`, `rect`, `roundRect`). Numbers are written with `String(n)`, the shortest text that parses back to the
 * same double: no rounding. Spike only (D-25): the engine does not import this.
 */

import { Path2D } from '@napi-rs/canvas';

type Native = Record<string, any>;

/** Ops that add to the native path themselves: the pending segments go in first, and the path is native from then on. */
const PATH_OPS = new Set(['arc', 'arcTo', 'ellipse', 'roundRect']);
/** Ops that change the transform: the pending segments are replayed under the old one. */
const TRANSFORM_OPS = new Set(['setTransform', 'transform', 'translate', 'scale', 'rotate', 'resetTransform']);

class PathBatcher {
  /** Segments added since the last flush, as SVG path data in the user space of the transform in force. */
  private d = '';
  /** Is there a subpath (a current point) in the path as a whole, native part included. */
  private open = false;
  /** The native current path already holds segments (so it is not just `d`). */
  private nativeDirty = false;
  private cached: Path2D | null = null;
  /** Counts the changes of the transform; the pending segments were all recorded under the one in force. */
  private version = 0;
  /** The last version handed out: a version names one transform and is never reused. */
  private issued = 0;
  /** `version` at each `save()`: `restore()` changes the transform only when the version has moved since. */
  private saved: number[] = [];

  constructor(private readonly ctx: Native) {}

  beginPath(): void {
    this.d = '';
    this.cached = null;
    this.open = false;
    if (this.nativeDirty) this.ctx.beginPath();
    this.nativeDirty = false;
  }

  private add(text: string): void {
    this.d += text;
    this.cached = null;
  }

  moveTo(x: number, y: number): void {
    if (!(Number.isFinite(x) && Number.isFinite(y))) return;
    this.add(`M${x} ${y}`);
    this.open = true;
  }

  lineTo(x: number, y: number): void {
    if (!(Number.isFinite(x) && Number.isFinite(y))) return;
    this.add(this.open ? `L${x} ${y}` : `M${x} ${y}`);
    this.open = true;
  }

  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    if (!(Number.isFinite(c1x) && Number.isFinite(c1y) && Number.isFinite(c2x) && Number.isFinite(c2y) && Number.isFinite(x) && Number.isFinite(y))) return;
    this.add(`${this.open ? '' : `M${c1x} ${c1y}`}C${c1x} ${c1y} ${c2x} ${c2y} ${x} ${y}`);
    this.open = true;
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    if (!(Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(x) && Number.isFinite(y))) return;
    this.add(`${this.open ? '' : `M${cx} ${cy}`}Q${cx} ${cy} ${x} ${y}`);
    this.open = true;
  }

  /** `rect` is moveTo, three lineTo and closePath (the canvas spec); the next segment after it starts at (x, y), as after any `Z`. */
  rect(x: number, y: number, w: number, h: number): void {
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h))) return;
    this.add(`M${x} ${y}L${x + w} ${y}L${x + w} ${y + h}L${x} ${y + h}Z`);
    this.open = true;
  }

  closePath(): void {
    if (!this.open) return;
    this.add('Z');
  }

  save(): void {
    this.saved.push(this.version);
  }

  /** The transform is about to change: the pending segments belong to the old one. */
  transforming(): void {
    this.flush();
    this.version = ++this.issued;
  }

  restore(): void {
    const version = this.saved.pop();
    if (version !== undefined && version !== this.version) {
      this.flush();
      this.version = version;
    }
  }

  /** Replays the pending segments into the native current path, under the transform now in force. */
  flush(): void {
    if (!this.d) return;
    const ctx = this.ctx;
    // Parsed back from our own text: the native calls are the ones the engine made, so the path is the same.
    const re = /([MLCQZ])([^MLCQZ]*)/g;
    for (let m = re.exec(this.d); m; m = re.exec(this.d)) {
      const n = m[2] ? m[2].trim().split(' ').map(Number) : [];
      if (m[1] === 'M') ctx.moveTo(n[0], n[1]);
      else if (m[1] === 'L') ctx.lineTo(n[0], n[1]);
      else if (m[1] === 'C') ctx.bezierCurveTo(n[0], n[1], n[2], n[3], n[4], n[5]);
      else if (m[1] === 'Q') ctx.quadraticCurveTo(n[0], n[1], n[2], n[3]);
      else ctx.closePath();
    }
    this.d = '';
    this.cached = null;
    this.nativeDirty = true;
  }

  /** The Path2D to hand the native call, or null when the native current path must be used (it holds earlier segments). */
  path(): Path2D | null {
    if (this.nativeDirty) {
      this.flush();
      return null;
    }
    if (!this.d) return null;
    return (this.cached ??= new Path2D(this.d));
  }

  /** An op that is not batched is about to run on the native path. */
  native(): void {
    this.flush();
    this.nativeDirty = true;
    this.open = true;
  }
}

/** The 2D context of `@napi-rs/canvas` with path construction batched; everything else goes straight through. */
export function batchContext<T extends object>(target: T): T {
  const batcher = new PathBatcher(target as Native);
  const own = new Map<string | symbol, unknown>();
  const bound = new Map<string | symbol, unknown>();
  const draw = (name: 'fill' | 'stroke' | 'clip') => (...args: unknown[]) => {
    if (args[0] !== undefined && typeof args[0] === 'object') return (target as Native)[name](...args); // an explicit Path2D
    const path = batcher.path();
    const rule = args[0];
    if (path) return rule === undefined ? (target as Native)[name](path) : (target as Native)[name](path, rule);
    return (target as Native)[name](...args);
  };
  own.set('beginPath', () => batcher.beginPath());
  own.set('moveTo', (x: number, y: number) => batcher.moveTo(x, y));
  own.set('lineTo', (x: number, y: number) => batcher.lineTo(x, y));
  own.set('bezierCurveTo', (a: number, b: number, c: number, d: number, e: number, f: number) => batcher.bezierCurveTo(a, b, c, d, e, f));
  own.set('quadraticCurveTo', (a: number, b: number, c: number, d: number) => batcher.quadraticCurveTo(a, b, c, d));
  own.set('rect', (x: number, y: number, w: number, h: number) => batcher.rect(x, y, w, h));
  own.set('closePath', () => batcher.closePath());
  own.set('fill', draw('fill'));
  own.set('stroke', draw('stroke'));
  own.set('clip', draw('clip'));
  own.set('isPointInPath', (...args: unknown[]) => {
    if (args[0] !== undefined && typeof args[0] === 'object') return (target as Native).isPointInPath(...args);
    const path = batcher.path();
    if (path) return (target as Native).isPointInPath(path, ...args);
    return (target as Native).isPointInPath(...args);
  });
  return new Proxy(target, {
    get(t, prop) {
      const mine = own.get(prop);
      if (mine) return mine;
      const value = Reflect.get(t, prop, t);
      if (typeof value !== 'function') return value;
      let fn = bound.get(prop);
      if (!fn) {
        const original = value as (...a: unknown[]) => unknown;
        if (typeof prop === 'string' && PATH_OPS.has(prop)) {
          fn = (...a: unknown[]) => {
            batcher.native();
            return original.apply(t, a);
          };
        } else if (typeof prop === 'string' && TRANSFORM_OPS.has(prop)) {
          fn = (...a: unknown[]) => {
            batcher.transforming();
            return original.apply(t, a);
          };
        } else if (prop === 'save') {
          fn = () => {
            batcher.save();
            return original.call(t);
          };
        } else if (prop === 'restore') {
          fn = () => {
            batcher.restore();
            return original.call(t);
          };
        } else fn = original.bind(t);
        bound.set(prop, fn);
      }
      return fn;
    },
    set(t, prop, value) {
      if (prop === 'currentTransform') batcher.transforming();
      return Reflect.set(t, prop, value, t);
    },
  });
}
