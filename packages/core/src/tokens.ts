/**
 * The colors of a project, read from its style lock (LOCK-02, D-03): `tokensOf(lock)` turns the lock's `palette.tokens` into
 * the object a theme names its colors from (`PALETTES.skinLit`), and `rampOf(lock, name)` reads a ramp dark to light.
 *
 * `@diorama/core` imports no schema, so both take the lock's shape structurally: a JSON import of `style.lock.json` fits it,
 * and TypeScript keeps the token names the JSON has, so a token deleted from the lock is a type error at each use (the
 * project check prints the file and line, D-07). A name that is not in the lock throws, at run time, an Error that names it:
 * a missing token is never a silent black fill.
 */

/** What `tokensOf` needs of a style lock. */
export interface TokenSource {
  palette: { tokens: Record<string, string> };
}

/** What `rampOf` needs of a style lock. */
export interface RampSource extends TokenSource {
  palette: { tokens: Record<string, string>; ramps: Record<string, readonly string[]> };
}

/** Reads of these never mean "a token": a serializer or an `await` probes for them. */
const PROBES = new Set(['then', 'toJSON', 'asymmetricMatch', '$$typeof']);

/**
 * The tokens of a lock as a frozen object, `{ ink: '#15131a', ... }`, in the order the lock lists them. Reading a name the
 * lock does not have throws `style lock: no token "<name>"`; keys, `JSON.stringify` and `in` behave as for a plain object.
 */
export function tokensOf<const L extends TokenSource>(lock: L): Readonly<L['palette']['tokens']> {
  const tokens = Object.freeze({ ...lock.palette.tokens });
  return new Proxy(tokens, {
    get(target, key, receiver) {
      if (typeof key === 'string' && !(key in target) && !PROBES.has(key)) throw new Error(`style lock: no token "${key}"`);
      return Reflect.get(target, key, receiver);
    },
  });
}

/** The colors of a ramp, dark to light, as the lock writes it; throws for a ramp or a token the lock does not have. */
export function rampOf(lock: RampSource, name: string): string[] {
  const ramp = Object.prototype.hasOwnProperty.call(lock.palette.ramps, name) ? lock.palette.ramps[name] : undefined;
  if (!ramp) throw new Error(`style lock: no ramp "${name}"`);
  const tokens = tokensOf(lock);
  return ramp.map((token) => (tokens as Record<string, string>)[token]);
}
