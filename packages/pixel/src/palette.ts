/**
 * The palette of a project (PIX-02, D-03, LOCK-02): the style lock's tokens in the order the lock declares them, as the only
 * colors a pixel asset can draw with. A drawing names a token (`'skin.2'`); the palette turns the name into an index of the
 * buffer, and an unknown name is an Error with a hint, never a silent black fill.
 *
 * Index 0 is transparent, so token `n` (counting from 1 in lock order) is index `n`. A sheet's PNG lists only the colors it
 * used, still in lock order (apps/cli/render/backends/pixel-worker.ts), so adding or reordering a token the sheet does not use
 * moves none of its indices.
 */

import { hexToOklab, oklabDistance, type Oklab } from '@diorama/core/color';

/** What a palette needs of a style lock: a JSON import of `style.lock.json` fits it, and keeps its token names for the types. */
export interface PaletteSource {
  palette: { tokens: Record<string, string> };
}

/** The most colors a pixel palette holds: index 0 is transparent and indices are one byte. */
export const MAX_PALETTE_COLORS = 255;

/**
 * Where a render writes down what it reads of the style lock (LOCK-03, D-38): called with a dotted path such as `palette.tokens.skin.2`
 * (the token `skin.2`, whose name has a dot of its own) or `palette.tokens` (the whole palette, in lock order).
 */
export type ReadRecorder = (path: string) => void;

/** The read-set path of one token. */
export const tokenPath = (token: string): string => `palette.tokens.${token}`;

/** The read-set path of the whole palette: every token, in the order the lock declares them. */
export const WHOLE_PALETTE = 'palette.tokens';

/**
 * A project's palette: its token names in lock order, and each token's color. Asking for a token (`index`) records that token as
 * read; asking for the lists (`names`, `rgb`, `size`) records the whole palette, because what they hold depends on every token.
 */
export interface Palette {
  /** The token names in the order the lock declares them: index `i + 1` is `names[i]`. Reading it reads the whole palette. */
  readonly names: readonly string[];
  /** The red, green and blue bytes of each token, in the same order. Reading it reads the whole palette. */
  readonly rgb: ReadonlyArray<readonly [number, number, number]>;
  /** How many tokens there are. Reading it reads the whole palette. */
  readonly size: number;
  /** Whether the lock has a token of this name. */
  has(token: string): boolean;
  /** The index (1 for the first token) of a token; throws `style lock: no token "<name>"` with the closest names when there is none. */
  index(token: string): number;
  /** The name of the token at an index from 1 to `size`. */
  nameOf(index: number): string;
}

/** The distance between two names: how many single-letter edits turn one into the other. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return previous[b.length];
}

/** Up to three token names nearest to `wanted`, closest first, ties in lock order. */
function closest(names: readonly string[], wanted: string): string[] {
  return names
    .map((name, order) => ({ name, order, distance: editDistance(name.toLowerCase(), wanted.toLowerCase()) }))
    .sort((p, q) => p.distance - q.distance || p.order - q.order)
    .slice(0, 3)
    .map((entry) => entry.name);
}

/**
 * The palette of a style lock. Throws when the lock has no token, more than 255, or a value that is not `#rrggbb`: the lock
 * schema refuses the first two before any drawing (`direction: pixel`), and this repeats it for a lock that skipped the schema.
 */
export function paletteOf(lock: PaletteSource, record?: ReadRecorder): Palette {
  const names = Object.keys(lock.palette.tokens);
  if (names.length === 0) throw new Error('style lock: the palette has no tokens: add a color under a name such as "ink" in palette.tokens');
  if (names.length > MAX_PALETTE_COLORS) throw new Error(`style lock: a pixel palette has at most ${MAX_PALETTE_COLORS} tokens, this one has ${names.length}`);
  const rgb = names.map((name): [number, number, number] => {
    const value = lock.palette.tokens[name];
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
    if (!match) throw new Error(`style lock: token "${name}" is "${value}", and a token is a #rrggbb color`);
    return [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)];
  });
  const byName = new Map(names.map((name, i) => [name, i + 1]));
  return {
    get names() {
      record?.(WHOLE_PALETTE);
      return names;
    },
    get rgb() {
      record?.(WHOLE_PALETTE);
      return rgb;
    },
    get size() {
      record?.(WHOLE_PALETTE);
      return names.length;
    },
    has(token) {
      record?.(tokenPath(token));
      return byName.has(token);
    },
    index(token) {
      const found = typeof token === 'string' ? byName.get(token) : undefined;
      if (found !== undefined) {
        record?.(tokenPath(token));
        return found;
      }
      const what = typeof token === 'string' ? token : String(token);
      const lookedLikeColor = typeof token === 'string' && /^(#|rgb|hsl)/i.test(token.trim());
      const advice = lookedLikeColor ? 'a drawing names a token of style.lock.json, never a color' : 'a drawing names a token of style.lock.json';
      throw new Error(`style lock: no token "${what}": ${advice}; the closest are ${closest(names, what).map((name) => `"${name}"`).join(', ')}`);
    },
    nameOf(index) {
      const name = names[index - 1];
      if (name !== undefined) record?.(tokenPath(name));
      if (name === undefined) throw new Error(`style lock: no token at index ${index}: the palette has ${names.length}`);
      return name;
    },
  };
}

const oklabs = new WeakMap<Palette, Oklab[]>();

/**
 * The index of the token nearest to a color (the distance is OKLab's, `oklabDistance` of `@diorama/core/color`), or 0 for a
 * color that is mostly transparent (alpha below 128). A color exactly halfway between two tokens, or one that two tokens share,
 * goes to the token the lock declares first, so the answer never depends on a sort that is not stable.
 */
export function snapToPalette(palette: Palette, r: number, g: number, b: number, a = 255): number {
  for (const [name, value] of [['r', r], ['g', g], ['b', b], ['a', a]] as const) {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error(`pixel: snapToPalette: ${name} is a whole number from 0 to 255, got ${value}`);
  }
  if (a < 128) return 0;
  let labs = oklabs.get(palette);
  if (!labs) {
    labs = palette.rgb.map(([pr, pg, pb]) => hexToOklab(hex(pr, pg, pb)));
    oklabs.set(palette, labs);
  }
  const wanted = hexToOklab(hex(r, g, b));
  let best = 1;
  let bestDistance = Infinity;
  for (let i = 0; i < labs.length; i++) {
    const distance = oklabDistance(wanted, labs[i]);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i + 1;
    }
  }
  return best;
}

const hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
