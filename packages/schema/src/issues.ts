/**
 * What a rejected JSON file says (D-19): every problem is a `{ code, path, hint }`, the code to branch on, the path of the
 * field in the document and a sentence that tells how to fix it. `validate` checks a value against a strict zod schema and
 * `parseJson` starts from text; neither throws, whatever the input (empty text, `null`, an array, half a document).
 *
 * Both hand back the value as it was read, not zod's rebuilt copy: callers write it out again (an outfit becomes source
 * code, an atlas is hashed) and key order and number formatting must stay the document's.
 */

import { z } from 'zod';

/** What went wrong: an unknown key, a value of another type, a required key left out, a value out of range, text that is not JSON, or nothing at all. */
export type SchemaCode = 'schema.unknown-key' | 'schema.wrong-type' | 'schema.missing' | 'schema.invalid-value' | 'schema.not-json' | 'schema.empty';

/** One problem of a document: the field's path (key names and array indexes; empty for the document itself) and how to fix it. */
export interface SchemaIssue {
  code: SchemaCode;
  path: (string | number)[];
  hint: string;
}

/** The outcome of `validate`: the value as given, or every issue found, in the order of the document. */
export type SchemaResult<T> = { ok: true; value: T } | { ok: false; issues: SchemaIssue[] };

/** The outcome of `parseJson`: like `SchemaResult`, and on failure the lines to print (`formatIssues`). */
export type ParsedJson<T> = { ok: true; value: T } | { ok: false; issues: SchemaIssue[]; lines: string[] };

/** The parts of a zod issue read here. */
interface RawIssue {
  code: string;
  path: PropertyKey[];
  message: string;
  keys?: string[];
  expected?: string;
  format?: string;
  values?: unknown[];
  errors?: RawIssue[][];
  note?: string;
  discriminator?: string;
  options?: unknown[];
}

const asPath = (path: PropertyKey[]): (string | number)[] => path.map(segment => (typeof segment === 'symbol' ? String(segment) : segment));

/** The value of `input` at `path`, and whether the document has anything there. */
function lookup(input: unknown, path: (string | number)[]): { found: boolean; value?: unknown } {
  let at: unknown = input;
  for (const segment of path) {
    if (at === null || typeof at !== 'object' || !Object.prototype.hasOwnProperty.call(at, segment)) return { found: false };
    at = (at as Record<string | number, unknown>)[segment];
  }
  return { found: true, value: at };
}

/** What a value is, in words: "a string", "an array", "null". */
function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  switch (typeof value) {
    case 'string':
      return 'a string';
    case 'number':
      return 'a number';
    case 'boolean':
      return 'a boolean';
    case 'object':
      return 'an object';
    default:
      return 'nothing';
  }
}

/** What zod expected, in words: "a number", "an object", "a whole number". */
function expectation(expected: string | undefined, format: string | undefined): string {
  if (expected === 'int' || format === 'safeint') return 'a whole number';
  if (expected === undefined) return 'another type';
  if (expected === 'null') return 'null';
  return `${/^[aeiou]/.test(expected) ? 'an' : 'a'} ${expected}`;
}

/** The schema's own view of `def` (zod keeps it on every schema); typed loosely because it differs by kind. */
type Def = { type?: string; shape?: Record<string, z.ZodType>; innerType?: z.ZodType; element?: z.ZodType; valueType?: z.ZodType; options?: z.ZodType[]; discriminator?: string; items?: z.ZodType[]; getter?: () => z.ZodType; in?: z.ZodType; values?: unknown[] };
const defOf = (schema: z.ZodType): Def => (schema as unknown as { def: Def }).def;

/** The keys the object schema at `path` allows, reading the schema the way the document is read; undefined where it cannot tell (a union, a record). */
function allowedKeys(schema: z.ZodType, path: (string | number)[], input: unknown): string[] | undefined {
  let at: z.ZodType | undefined = schema;
  let value: unknown = input;
  for (let i = 0; i <= path.length; i++) {
    // Unwrap what only wraps another schema.
    for (let guard = 0; at && guard < 16; guard++) {
      const def = defOf(at);
      if (def.type === 'optional' || def.type === 'nullable' || def.type === 'default' || def.type === 'readonly' || def.type === 'nonoptional') at = def.innerType;
      else if (def.type === 'pipe') at = def.in;
      else if (def.type === 'lazy') at = def.getter?.();
      else if (def.type === 'union' || def.type === 'discriminatedUnion') {
        const options = def.options ?? [];
        const key = def.discriminator;
        const chosen = key && value && typeof value === 'object' ? options.find(option => { const tag = defOf(option).shape?.[key]; return tag !== undefined && defOf(tag).values?.includes((value as Record<string, unknown>)[key]); }) : undefined;
        at = chosen ?? options[0];
      } else break;
    }
    if (!at) return undefined;
    const def = defOf(at);
    if (i === path.length) return def.type === 'object' && def.shape ? Object.keys(def.shape) : undefined;
    const segment = path[i];
    value = value !== null && typeof value === 'object' ? (value as Record<string | number, unknown>)[segment] : undefined;
    if (def.type === 'object' && def.shape) at = def.shape[String(segment)];
    else if (def.type === 'array') at = def.element;
    else if (def.type === 'record') at = def.valueType;
    else if (def.type === 'tuple') at = def.items?.[Number(segment)];
    else return undefined;
  }
  return undefined;
}

/** Where a path sits in the document, as one number per step (the key's or index's position), so issues can be listed in the document's order. A key the document does not have goes last. */
function position(input: unknown, path: (string | number)[]): number[] {
  const out: number[] = [];
  let at: unknown = input;
  for (const segment of path) {
    if (Array.isArray(at)) out.push(typeof segment === 'number' ? segment : Number.MAX_SAFE_INTEGER);
    else if (at !== null && typeof at === 'object') {
      const index = Object.keys(at).indexOf(String(segment));
      out.push(index < 0 ? Number.MAX_SAFE_INTEGER : index);
    } else out.push(Number.MAX_SAFE_INTEGER);
    at = at !== null && typeof at === 'object' ? (at as Record<string | number, unknown>)[segment] : undefined;
  }
  return out;
}

const compare = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length - b.length;
};

const quote = (value: unknown): string => (typeof value === 'string' ? `"${value}"` : JSON.stringify(value));

/** Turns zod's issues into ours: one per problem, a union reduced to the branch the document was nearest to. */
function convert(raw: RawIssue, prefix: (string | number)[], input: unknown, schema: z.ZodType, out: SchemaIssue[]): void {
  const path = [...prefix, ...asPath(raw.path)];
  const found = lookup(input, path);
  switch (raw.code) {
    case 'unrecognized_keys': {
      const allowed = allowedKeys(schema, path, input);
      for (const key of raw.keys ?? []) {
        const meant = allowed?.find(name => name.toLowerCase() === key.toLowerCase());
        const hint = `unknown key "${key}"${meant ? ` (did you mean "${meant}"?)` : ''}${allowed ? `. Allowed keys: ${allowed.join(', ')}` : ''}`;
        out.push({ code: 'schema.unknown-key', path: [...path, key], hint });
      }
      return;
    }
    case 'invalid_type': {
      if (!found.found || found.value === undefined) out.push({ code: 'schema.missing', path, hint: `required: add it (${expectation(raw.expected, raw.format)})` });
      else out.push({ code: 'schema.wrong-type', path, hint: `expected ${expectation(raw.expected, raw.format)}, got ${describe(found.value)}` });
      return;
    }
    case 'invalid_value': {
      const values = (raw.values ?? []).map(quote).join(', ');
      out.push({ code: 'schema.invalid-value', path, hint: `expected one of ${values}${found.found ? `, got ${quote(found.value)}` : ''}` });
      return;
    }
    case 'invalid_union': {
      const branches = raw.errors ?? [];
      if (branches.length === 0) {
        const options = (raw.options ?? []).map(quote).join(', ');
        out.push({ code: 'schema.invalid-value', path, hint: raw.discriminator ? `expected one of ${options}${found.found ? `, got ${quote(found.value)}` : ''}` : raw.message });
        return;
      }
      // The branch with the fewest problems is the one the document meant.
      const nearest = branches.reduce((best, branch) => (branch.length < best.length ? branch : best));
      for (const inner of nearest) convert(inner, path, input, schema, out);
      return;
    }
    default:
      out.push({ code: 'schema.invalid-value', path, hint: raw.message.replace(/^Invalid input: /, '') });
  }
}

/** Checks a value against a schema. Every problem comes back, in the order of the document; the value is returned as it was given. */
export function validate<S extends z.ZodType>(value: unknown, schema: S): SchemaResult<z.infer<S>> {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, value: value as z.infer<S> };
  const issues: SchemaIssue[] = [];
  for (const raw of result.error.issues as unknown as RawIssue[]) convert(raw, [], value, schema, issues);
  // Array.prototype.sort is stable: issues at the same place stay in zod's order.
  const ranked = issues.map(issue => ({ issue, at: position(value, issue.path) }));
  ranked.sort((a, b) => compare(a.at, b.at));
  return { ok: false, issues: ranked.map(entry => entry.issue) };
}

/** Reads JSON text and checks it against a schema: blank text is `schema.empty`, text that does not parse is `schema.not-json`, never an exception. `source` names the file in the lines to print. */
export function parseJson<S extends z.ZodType>(text: string, schema: S, source: string): ParsedJson<z.infer<S>> {
  const fail = (issues: SchemaIssue[]): ParsedJson<z.infer<S>> => ({ ok: false, issues, lines: formatIssues(source, issues) });
  if (text.trim() === '') return fail([{ code: 'schema.empty', path: [], hint: 'the file is empty: it needs a JSON document' }]);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return fail([{ code: 'schema.not-json', path: [], hint: `not valid JSON (${error instanceof Error ? error.message : String(error)})` }]);
  }
  const result = validate(value, schema);
  return result.ok ? result : fail(result.issues);
}

/** The path as people write it: `meta.frames[2].x`, and `(root)` for the document itself. */
export function pathText(path: (string | number)[]): string {
  if (path.length === 0) return '(root)';
  return path.map((segment, i) => (typeof segment === 'number' ? `[${segment}]` : i === 0 ? segment : `.${segment}`)).join('');
}

/** The lines a command prints for the issues of a file: `<file>: <path>: <hint> [<code>]`. */
export function formatIssues(source: string, issues: SchemaIssue[]): string[] {
  return issues.map(issue => `${source}: ${pathText(issue.path)}: ${issue.hint} [${issue.code}]`);
}
