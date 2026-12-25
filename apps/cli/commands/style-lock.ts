/**
 * `npm run style-lock -- init <project> --from-theme | migrate <project> | show <project> [--json]`: the project's style lock
 * (`style.lock.json`, LOCK-01, D-01).
 *
 *   init --from-theme   writes the lock of a project whose colors still live in `src/theme.ts`: the real `PALETTES` and `RAMPS`
 *                       (imported with tsx in a child process, never read with a regex) become tokens and ramps under
 *                       the theme's own names (D-43). A ramp color that is a literal and no token gets a new token named
 *                       by its ramp and step (`furPaleLit`). Before anything is written, the lock must rebuild every value
 *                       the theme exports, string for string (LOCK-02); a color literal anywhere else in the theme, which
 *                       is neither a token nor a derivation of one, stops the command with its location.
 *   migrate             validates the lock, upgrades an older version (2 is current; a version 1 lock reads as it is and is
 *                       rewritten as version 2) and rewrites the file in its canonical form: the order of the fields is the
 *                       schema's, a ramp keeps its order. On a version 2 lock in canonical form it changes nothing.
 *   show                what the lock holds, or the lock itself with `--json`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import pc from 'picocolors';
import ts from 'typescript';
import { DEFAULT_LIGHT_DIRECTION } from '@diorama/core/heuristics';
import { parseStyleLock, type StyleLock } from '@diorama/schema';
import { findProject, missingProject } from '../project.js';
import { lockHashOf } from '../render/lock-hash.js';

/** The file at a project's root. */
export const STYLE_LOCK_FILE = 'style.lock.json';

/** Throws an Error whose message is the whole report (the dispatcher prints it as `Error: ...` and exits 1). */
function refuse(message: string, hint?: string): never {
  throw new Error(hint ? `${message}\n${hint}` : message);
}

/** What the child process reports of the theme. */
export interface ThemeSnapshot {
  palettes: Record<string, string> | null;
  ramps: Record<string, { lit: string; base: string; dark: string }> | null;
  camera: { tilt: number; heightBoost?: number } | null;
  characterHeight: number | null;
}

const COLOR = /(?<![\w#&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i;
const STEPS = ['dark', 'base', 'lit'] as const;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The lock in its canonical form as text: the schema's order of fields, two spaces, a final newline. */
export function formatStyleLock(lock: StyleLock): string {
  const { palette, outline, camera, overrides } = lock;
  const ordered = {
    version: lock.version,
    direction: lock.direction,
    palette: { tokens: palette.tokens, ramps: palette.ramps, ...(palette.emissive !== undefined ? { emissive: palette.emissive } : {}) },
    outline: { mode: outline.mode, ...(outline.token !== undefined ? { token: outline.token } : {}), ...(outline.weight !== undefined ? { weight: outline.weight } : {}) },
    light: lock.light,
    camera: { tilt: camera.tilt, ...(camera.heightBoost !== undefined ? { heightBoost: camera.heightBoost } : {}) },
    scale: lock.scale,
    ...(lock.materials !== undefined
      ? { materials: Object.fromEntries(Object.entries(lock.materials).map(([name, m]) => [name, { ramp: m.ramp, pattern: m.pattern, brush: m.brush, ...(m.scale !== undefined ? { scale: m.scale } : {}) }])) }
      : {}),
    ...(lock.maps !== undefined ? { maps: lock.maps } : {}),
    ...(lock.facings !== undefined ? { facings: lock.facings } : {}),
    overrides: overrides.map((o) => ({ target: o.target, field: o.field, value: o.value, reason: o.reason })),
  };
  // A list of plain values (a ramp, a vector) reads better on one line.
  const text = JSON.stringify(ordered, null, 2).replace(/\[\n\s+([^[\]{}]*?)\n\s*\]/g, (_, items: string) => `[${items.split(/,\n\s+/).join(', ')}]`);
  return `${text}\n`;
}

/** The place of a node in a theme: `src/theme.ts:42`. */
const where = (file: ts.SourceFile, node: ts.Node) => `src/theme.ts:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;

/** The initializer object of `export const <name> = { ... }` in a source file. */
function objectOf(file: ts.SourceFile, name: string): ts.ObjectLiteralExpression | undefined {
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name && declaration.initializer) {
        let init: ts.Expression = declaration.initializer;
        while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
        if (ts.isObjectLiteralExpression(init)) return init;
      }
    }
  }
  return undefined;
}

const propertyName = (property: ts.ObjectLiteralElementLike): string | undefined =>
  ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : undefined;

/**
 * The lock a theme's colors make: tokens under the theme's names, one ramp per `RAMPS` entry written dark, base, lit, and a new
 * token for each ramp color that is a literal. Throws an Error that says where when the theme has a color it cannot place or
 * when the lock would not rebuild a value of the theme.
 */
export function lockFromTheme(snapshot: ThemeSnapshot, themeSource: string): { lock: StyleLock; added: string[] } {
  const { palettes, ramps } = snapshot;
  if (!palettes || !ramps) refuse('src/theme.ts does not export PALETTES and RAMPS: there is nothing to migrate.', 'A theme exports PALETTES (name: "#rrggbb") and RAMPS ({ lit, base, dark } of those names).');
  const file = ts.createSourceFile('theme.ts', themeSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const palettesNode = objectOf(file, 'PALETTES');
  const rampsNode = objectOf(file, 'RAMPS');
  if (/export const PALETTES\s*=\s*tokensOf\(/.test(themeSource)) refuse('src/theme.ts already builds PALETTES from a style lock: there is nothing to migrate.');
  if (!palettesNode || !rampsNode) refuse('src/theme.ts must declare `export const PALETTES = { ... }` and `export const RAMPS = { ... }` as object literals.');

  const tokens: Record<string, string> = {};
  for (const [name, value] of Object.entries(palettes)) {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/.test(value)) refuse(`src/theme.ts: PALETTES.${name} is ${JSON.stringify(value)}: a token is a lowercase #rrggbb color.`);
    tokens[name] = value;
  }
  const added: string[] = [];
  const lockRamps: Record<string, string[]> = {};
  const literalsInRamps = new Set<ts.Node>();

  for (const property of rampsNode.properties) {
    const rampName = propertyName(property);
    if (rampName === undefined || !ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer)) refuse(`${where(file, property)}: a ramp is written \`name: { lit, base, dark }\`.`);
    const steps = new Map<string, string>();
    for (const step of property.initializer.properties) {
      const stepName = propertyName(step);
      if (stepName === undefined || !ts.isPropertyAssignment(step) || !(STEPS as readonly string[]).includes(stepName)) refuse(`${where(file, step)}: ramp "${rampName}" has a step other than lit, base and dark.`);
      const value = ts.isParenthesizedExpression(step.initializer) ? step.initializer.expression : step.initializer;
      const actual = ramps[rampName]?.[stepName as (typeof STEPS)[number]];
      if (ts.isPropertyAccessExpression(value) && ts.isIdentifier(value.expression) && value.expression.text === 'PALETTES') {
        if (!(value.name.text in tokens)) refuse(`${where(file, step)}: PALETTES has no "${value.name.text}".`);
        steps.set(stepName, value.name.text);
      } else if (ts.isStringLiteral(value) && COLOR.test(value.text)) {
        const name = `${rampName}${capital(stepName)}`;
        if (name in tokens) refuse(`${where(file, step)}: the color ${value.text} of ramp "${rampName}" would become the token "${name}", which already exists. Add it to PALETTES under a name of your own and use that name here.`);
        if (actual !== value.text) refuse(`${where(file, step)}: ramp "${rampName}" builds ${JSON.stringify(actual)} for ${stepName}, not ${value.text}.`);
        tokens[name] = value.text;
        added.push(name);
        steps.set(stepName, name);
        literalsInRamps.add(value);
      } else refuse(`${where(file, step)}: the ${stepName} of ramp "${rampName}" is neither a PALETTES token nor a color: write it as a token in PALETTES and name it here.`);
    }
    if (steps.size !== 3) refuse(`${where(file, property)}: ramp "${rampName}" needs lit, base and dark.`);
    lockRamps[rampName] = STEPS.map((step) => steps.get(step)!);
  }
  for (const name of Object.keys(ramps)) if (!(name in lockRamps)) refuse(`RAMPS.${name} is built outside the RAMPS literal: write it in place so it can be read.`);

  // A color literal anywhere else is neither a token nor a derivation of one.
  const stray: string[] = [];
  const inside = (node: ts.Node, container: ts.Node) => node.pos >= container.pos && node.end <= container.end;
  const scan = (node: ts.Node): void => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && COLOR.test(node.text) && !inside(node, palettesNode) && !literalsInRamps.has(node)) {
      const import_ = ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent);
      if (!import_) stray.push(`${where(file, node)}: ${node.text}`);
    }
    ts.forEachChild(node, scan);
  };
  scan(file);
  if (stray.length > 0) refuse(`src/theme.ts has ${stray.length === 1 ? 'a color' : `${stray.length} colors`} that is not a token:\n${stray.map((line) => `  ${line}`).join('\n')}`, 'Move each into PALETTES under a name, use the name where the color was, check that nothing changed, then run this again.');

  const lock: StyleLock = {
    version: 2,
    direction: 'volume',
    palette: { tokens, ramps: lockRamps },
    outline: { mode: 'single', token: 'ink' in tokens ? 'ink' : Object.keys(tokens)[0] },
    light: { direction: DEFAULT_LIGHT_DIRECTION },
    camera: { tilt: snapshot.camera?.tilt ?? 48, ...(snapshot.camera?.heightBoost !== undefined ? { heightBoost: snapshot.camera.heightBoost } : {}) },
    scale: { character: snapshot.characterHeight ?? 80 },
    facings: 4,
    overrides: [],
  };

  // The round trip: what the lock rebuilds is what the theme exports, string for string.
  for (const [name, value] of Object.entries(palettes)) if (lock.palette.tokens[name] !== value) refuse(`round trip: token "${name}" is ${lock.palette.tokens[name]}, the theme says ${value}.`);
  for (const [name, ramp] of Object.entries(ramps)) {
    const [dark, base, lit] = lockRamps[name].map((token) => tokens[token]);
    if (dark !== ramp.dark || base !== ramp.base || lit !== ramp.lit) refuse(`round trip: ramp "${name}" rebuilds ${dark}, ${base}, ${lit}, the theme says ${ramp.dark}, ${ramp.base}, ${ramp.lit}.`);
  }
  return { lock, added };
}

/** Imports a project's theme in a child process and returns what `lockFromTheme` needs. */
function snapshotOf(projectDir: string): ThemeSnapshot {
  const script = resolve(import.meta.dirname, 'style-lock-theme.ts');
  try {
    const out = execFileSync(process.execPath, ['--import', 'tsx', script, join(projectDir, 'src', 'theme.ts'), join(projectDir, 'src', 'space.ts')], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(out) as ThemeSnapshot;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    return refuse(`could not import src/theme.ts: ${stderr ? stderr.split('\n').slice(-6).join('\n') : (error as Error).message}`);
  }
}

export async function runStyleLock(positionals: string[], flags: Record<string, string | true>): Promise<void> {
  const [action, name] = positionals;
  if (action !== 'init' && action !== 'migrate' && action !== 'show') refuse('say what to do with the style lock: init, migrate or show.', 'npm run style-lock -- init <project> --from-theme\nnpm run style-lock -- migrate <project>\nnpm run style-lock -- show <project> [--json]');
  if (!name) refuse('a project name is required.', `npm run style-lock -- ${action} <project>`);
  const root = resolve(process.cwd());
  // A project by name, or a folder that holds the same files (the template of `new-project`, `templates/project`).
  const folder = resolve(root, name);
  const ref = findProject(name, root) ?? (existsSync(join(folder, 'src', 'theme.ts')) && folder.startsWith(`${root}${sep}`) ? { name: basename(folder), root: 'projects' as const, dir: folder, rel: relative(root, folder).split(sep).join('/') } : undefined);
  if (!ref) {
    const { message, hint } = missingProject(name, root);
    refuse(message, hint);
  }
  const lockPath = join(ref.dir, STYLE_LOCK_FILE);

  if (action === 'init') {
    if (!flags['from-theme']) refuse('init needs a source for the lock: --from-theme reads src/theme.ts.', `npm run style-lock -- init ${ref.rel} --from-theme`);
    if (existsSync(lockPath) && !flags['force']) refuse(`${ref.rel}/${STYLE_LOCK_FILE} exists already.`, `npm run style-lock -- migrate ${ref.rel} rewrites it; --force writes it again from the theme.`);
    const themePath = join(ref.dir, 'src', 'theme.ts');
    if (!existsSync(themePath)) refuse(`${ref.rel}/src/theme.ts does not exist: there is nothing to migrate.`);
    const { lock, added } = lockFromTheme(snapshotOf(ref.dir), readFileSync(themePath, 'utf8'));
    const checked = parseStyleLock(JSON.stringify(lock), `${ref.rel}/${STYLE_LOCK_FILE}`);
    if (!checked.ok) refuse(`the lock built from the theme does not fit its schema:\n${checked.lines.join('\n')}`);
    writeFileSync(lockPath, formatStyleLock(lock));
    console.log(pc.green(`${ref.rel}/${STYLE_LOCK_FILE}: ${Object.keys(lock.palette.tokens).length} tokens, ${Object.keys(lock.palette.ramps).length} ramps${added.length ? `, new tokens ${added.join(', ')}` : ''}.`));
    console.log(`Next: build PALETTES in ${ref.rel}/src/theme.ts with tokensOf(lock) of @diorama/core (the diorama-style skill shows how), then npm run check -- ${ref.rel}.`);
    return;
  }

  if (!existsSync(lockPath)) refuse(`${ref.rel} has no ${STYLE_LOCK_FILE}.`, `npm run style-lock -- init ${ref.rel} --from-theme`);
  const parsed = parseStyleLock(readFileSync(lockPath, 'utf8'), `${ref.rel}/${STYLE_LOCK_FILE}`);
  if (!parsed.ok) refuse(parsed.lines.join('\n'));
  const lock = parsed.value;

  if (action === 'migrate') {
    // `parseStyleLock` has read any supported version as the version 2 value, so writing it is the upgrade; a version 2 file in its
    // canonical form is written back as it is, and then nothing is touched.
    const before = readFileSync(lockPath, 'utf8');
    const from = (JSON.parse(before) as { version: number }).version;
    const text = formatStyleLock(lock);
    const changed = text !== before;
    if (changed) writeFileSync(lockPath, text);
    const said = from !== lock.version ? `upgraded from version ${from} to ${lock.version}` : `version ${lock.version} (current)${changed ? ', rewritten in canonical form' : ', already in canonical form'}`;
    console.log(pc.green(`${ref.rel}/${STYLE_LOCK_FILE}: ${said}.`));
    return;
  }

  if (flags['json']) {
    process.stdout.write(`${JSON.stringify(lock, null, 2)}\n`);
    return;
  }
  const tokenCount = Object.keys(lock.palette.tokens).length;
  console.log(`${pc.bold(`${ref.rel}/${STYLE_LOCK_FILE}`)}: version ${lock.version}, direction ${lock.direction}`);
  console.log(`  ${tokenCount} tokens, ${Object.keys(lock.palette.ramps).length} ramps, ${lock.overrides.length} overrides`);
  console.log(`  outline ${lock.outline.mode}, facings ${lock.facings ?? 4}, hash ${lockHashOf(lock).slice(0, 12)}`);
}
