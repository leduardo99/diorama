/**
 * `npm run review -- <project> <sheet> [--with <sheet>] [--kind <kind>] [--clip <name>] [--zoom N]`: the review images of a pixel sheet (CHK-08,
 * D-26). They are made of the SAME render export writes (the project's render cache, apps/cli/render/project-sheets.ts), so what is looked at is
 * what ships, and they are written to `<project>/review/<sheet>.<kind>.png`, never to `assets/`. The command prints where it wrote each image and
 * which judgment rule asks what to look for in it, and nothing else: a judgment is made by the eyes of the person or the agent that looks, and is
 * never passed, failed or scored.
 *
 * The seven images (packages/pixel/src/review/images.ts): gray (value), silhouette (shape), flipped (mirror), one-to-one (no enlargement), side by
 * side (the sheet beside another one of its set), filmstrip (a clip's frames in a row, its still states at both ends) and onion skin (each frame of a
 * clip with the one before and the one after behind it). Every image sits on one flat gray ground, the middle of the lock's darkest and lightest
 * colors, and is enlarged by a whole number (`--zoom`, default 4) except the one-to-one image, which never is.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import pc from 'picocolors';
import {
  REVIEW_KINDS, clipsOf, cropPicture, enlarged, extremes, filmstrip, flipped, gray, layColumn, layRow, middleGray, oneToOne, onBackground, onionSkin, pictureOf, shrunk, sideBySide, silhouette, stillOf,
  IndexedBuffer, type ClipView, type Picture, type ReviewKind, type Rgb,
} from '@diorama/pixel';
import { parseStyleLock, type AtlasDocument } from '@diorama/schema';
import { directionOf } from '../directions.js';
import { decodePng, encodeIndexedPng } from '../png.js';
import { findProject, listSheets, missingProject, LAYOUT } from '../project.js';
import { openProjectRenderer } from '../render/project-sheets.js';
import { SheetError } from '../render/backend.js';
import { loadRules } from '../rules.js';

/** Throws an Error whose message is the whole report (the dispatcher prints it as `Error: ...` and exits 1). */
function refuse(message: string, hint?: string): never {
  throw new Error(hint ? `${message}\n${hint}` : message);
}

/** The most an image is enlarged: a larger one is a typo, and a sheet's strip would pass the size of a buffer. */
const MAX_ZOOM = 16;
/** The default enlargement: a 16 px cell reads at 64 px. */
const DEFAULT_ZOOM = 4;
/** Clear pixels between the cells of a strip, and between a sheet's rows. */
const GAP = 2;

/** A name that is safe in a file name: a clip is named by the sheet's own data, and that name becomes part of a path. */
const SAFE_NAME = /^[A-Za-z0-9_-]+$/;

/** What a sheet is made of, for the images: its cells by row (direction) and column (frame), the clips it declares and the atlas. */
interface Cells {
  grid: Picture[][];
  clips: ClipView[];
  atlas: AtlasDocument | null;
}

/** The picture of a PNG: every pixel is clear or one opaque color, at most 255 colors. A sheet that is not pixel art is refused with the way out. */
function pictureOfPng(png: Uint8Array, what: string): Picture {
  let decoded;
  try {
    decoded = decodePng(Buffer.from(png));
  } catch (err) {
    refuse(`${what}: the image cannot be read as a PNG: ${(err as Error).message}`);
  }
  const { width, height, channels, pixels } = decoded;
  const buffer = new IndexedBuffer(width, height);
  const colors: Rgb[] = [];
  const known = new Map<number, number>();
  for (let i = 0; i < width * height; i++) {
    const alpha = channels === 4 ? pixels[i * 4 + 3] : 255;
    if (alpha === 0) continue;
    if (alpha !== 255) refuse(`${what}: the pixel at (${i % width}, ${Math.floor(i / width)}) is semi-transparent: review images are made for pixel sheets, where a pixel is clear or one color.`, 'Use npm run contact for a sheet that is not pixel art.');
    const key = (pixels[i * channels] << 16) | (pixels[i * channels + 1] << 8) | pixels[i * channels + 2];
    let index = known.get(key);
    if (index === undefined) {
      if (colors.length === 255) refuse(`${what}: the sheet has more than 255 different colors: review images are made for pixel sheets, which have at most 255.`, 'Use npm run contact for a sheet that is not pixel art.');
      colors.push([pixels[i * channels], pixels[i * channels + 1], pixels[i * channels + 2]]);
      index = colors.length;
      known.set(key, index);
    }
    buffer.data[i] = index;
  }
  return pictureOf(buffer, colors);
}

/** The last whole number of a frame's name: `SW_3` and `frame_3` are frame 3. */
const frameNumberOf = (name: string, fallback: number): number => {
  const match = /(\d+)$/.exec(name);
  return match ? Number(match[1]) : fallback;
};

/** The cells of a drawn sheet, in art pixels (an export made at a scale is shrunk back), rows being its directions and columns its frames. */
function cellsOf(rendered: { pages: Uint8Array[]; atlas: AtlasDocument | null }, sheet: string): Cells {
  const whole = pictureOfPng(rendered.pages[0], sheet);
  const atlas = rendered.atlas;
  if (atlas === null) return { grid: [[whole]], clips: [], atlas };
  const scale = typeof atlas.meta.scale === 'number' && Number.isInteger(atlas.meta.scale) && atlas.meta.scale >= 1 ? atlas.meta.scale : 1;
  let art: Picture;
  try {
    art = scale === 1 ? whole : shrunk(whole, scale);
  } catch (err) {
    refuse(`${sheet}: the image is not a whole number of ${scale}-pixel blocks, so it cannot be shown at its own size: ${(err as Error).message}`);
  }
  const entries = Object.entries(atlas.frames);
  const columns = Math.max(...entries.map(([name], i) => frameNumberOf(name, i))) + 1;
  const grid: Picture[][] = [];
  for (const [i, [name, frame]] of entries.entries()) {
    const [x, y, w, h] = [frame.x / scale, frame.y / scale, frame.width / scale, frame.height / scale];
    if (![x, y, w, h].every(Number.isInteger)) refuse(`${sheet}: the frame ${name} does not sit on whole art pixels.`);
    const column = frameNumberOf(name, i);
    const rowAt = Math.floor(i / columns);
    (grid[rowAt] ??= [])[column] = cropPicture(art, x, y, w, h);
  }
  for (const [r, cells] of grid.entries()) {
    for (let c = 0; c < columns; c++) if (!cells[c]) refuse(`${sheet}: the sheet has no frame at row ${r}, column ${c}, so its rows cannot be laid out.`);
  }
  return { grid, clips: clipsOf(atlas), atlas };
}

/** The darkest and the lightest color of the project's lock, by integer luma; the lock is the project's own colors, so the images use no other. */
function lockColors(projectDir: string, rel: string): Rgb[] {
  const file = join(projectDir, 'style.lock.json');
  if (!existsSync(file)) refuse(`${rel} has no style.lock.json: review images use its colors.`, 'npm run style-lock -- init <project> makes one.');
  const lock = parseStyleLock(readFileSync(file, 'utf8'), `${rel}/style.lock.json`);
  if (!lock.ok) refuse(lock.lines.join('\n'));
  return Object.values(lock.value.palette.tokens).map((hex): Rgb => {
    const match = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!match) refuse(`${rel}/style.lock.json: "${hex}" is not a color written #rrggbb.`);
    return [parseInt(match[1].slice(0, 2), 16), parseInt(match[1].slice(2, 4), 16), parseInt(match[1].slice(4, 6), 16)];
  });
}

/** The cells of a clip in the order they are looked at: its still state before it and its still state after it when it joins two, then its own frames. */
function sequenceOf(clip: ClipView, atlas: AtlasDocument | null): { columns: number[]; first: number } {
  const before = clip.from !== undefined ? stillOf(atlas, clip.from) : null;
  const after = clip.to !== undefined ? stillOf(atlas, clip.to) : null;
  return { columns: [...(before !== null ? [before] : []), ...clip.columns, ...(after !== null ? [after] : [])], first: before !== null ? 1 : 0 };
}

/** The clips a run makes strips of: the one named, or every clip the sheet declares, or the whole row of cells as one clip that does not loop. */
function clipsFor(cells: Cells, wanted: string | undefined): ClipView[] {
  if (wanted !== undefined) {
    const found = cells.clips.find((clip) => clip.name === wanted);
    if (!found) refuse(`the sheet declares no clip "${wanted}".`, cells.clips.length > 0 ? `Its clips: ${cells.clips.map((clip) => clip.name).join(', ')}.` : 'It declares no clip: leave --clip out.');
    return [found];
  }
  if (cells.clips.length > 0) return cells.clips;
  return [{ name: '', columns: cells.grid[0].map((_, column) => column), loop: false }];
}

/** The rule ids that name a review image: what to read to know what the image is for. */
function rulesFor(kind: ReviewKind, root: string): string[] {
  try {
    return loadRules(root).filter(({ rule }) => rule.review?.includes(kind)).map(({ rule }) => rule.id);
  } catch {
    return [];
  }
}

export async function runReview(positionals: string[], flags: Record<string, string | true>): Promise<void> {
  const [name, sheetArg] = positionals;
  if (!name || !sheetArg) refuse('say which project and which sheet to look at.', 'npm run review -- <project> <sheet> [--with <sheet>] [--kind <kind>] [--clip <name>] [--zoom N]');
  const root = resolve(process.cwd());
  const ref = findProject(name, root);
  if (!ref) {
    const { message, hint } = missingProject(name, root);
    refuse(message, hint);
  }
  if (directionOf(ref).id !== 'pixel') refuse(`${ref.rel} is not a pixel project: review images are made for pixel sheets.`, 'Use npm run contact -- <project> <sheet> to look at a sheet of another direction.');

  // A sheet is one of the project's own sheets, by the id its listing gives: nothing in the name can reach outside sheets/ or review/ (T-02-38).
  const sheets = listSheets(ref.dir);
  const sheetOf = (given: string, flag: string): string => {
    const id = given.replace(/\\/g, '/').replace(/\.(png|ts)$/i, '');
    if (!sheets.includes(id)) refuse(`no sheet "${given}"${flag === 'sheet' ? '' : ` for ${flag}`} in ${ref.rel}/${LAYOUT.sheets}/.`, `npm run list -- ${ref.name} shows its sheets.`);
    return id;
  };
  const sheet = sheetOf(sheetArg, 'sheet');

  const kindFlag = flags['kind'];
  if (kindFlag === true) refuse(`--kind takes one of ${REVIEW_KINDS.join(', ')}.`);
  if (kindFlag !== undefined && !(REVIEW_KINDS as readonly string[]).includes(kindFlag)) refuse(`"${kindFlag}" is not a review image. They are: ${REVIEW_KINDS.join(', ')}.`);
  const kinds: readonly ReviewKind[] = kindFlag === undefined ? REVIEW_KINDS : [kindFlag as ReviewKind];

  const zoomFlag = flags['zoom'];
  if (zoomFlag === true) refuse('--zoom takes a whole number from 1 to 16.');
  const zoom = zoomFlag === undefined ? DEFAULT_ZOOM : Number(zoomFlag);
  if (!Number.isInteger(zoom) || zoom < 1 || zoom > MAX_ZOOM) refuse(`--zoom is a whole number from 1 to ${MAX_ZOOM}, got "${String(zoomFlag)}".`);

  const clipFlag = flags['clip'];
  if (clipFlag === true) refuse('--clip takes the name of a clip of the sheet.');

  const withFlag = flags['with'];
  if (withFlag === true) refuse('--with takes the name of a second sheet of the project.', 'npm run review -- <project> <sheet> --with <other sheet>');
  let partner: string | undefined;
  if (withFlag !== undefined) {
    partner = sheetOf(withFlag, '--with');
    if (partner === sheet) refuse('--with names the same sheet: put it beside another one of its set.');
  } else {
    // Beside the first other sheet of its own folder, else the first other sheet of the project: a set is looked at together.
    const folder = sheet.includes('/') ? sheet.slice(0, sheet.lastIndexOf('/') + 1) : '';
    const others = sheets.filter((other) => other !== sheet);
    partner = others.find((other) => other.startsWith(folder) && !other.slice(folder.length).includes('/')) ?? others[0];
  }

  const colors = lockColors(ref.dir, ref.rel);
  const { dark, light } = extremes(colors);
  const ground = middleGray(colors);

  let partnerCells: Cells | undefined;
  const renderer = await openProjectRenderer(ref, root);
  let cells: Cells;
  try {
    const rendered = await renderer.render(`${sheet}.ts`);
    if (rendered.format !== 'png') refuse(`${sheet}: review images read PNG only, and ${ref.rel}/diorama.config.json exports ${rendered.format}.`);
    cells = cellsOf(rendered, sheet);
    if (partner !== undefined && kinds.includes('side-by-side')) {
      const second = await renderer.render(`${partner}.ts`);
      if (second.format === 'png') partnerCells = cellsOf(second, partner);
    }
  } catch (err) {
    if (err instanceof SheetError) refuse(err.message);
    throw err;
  } finally {
    await renderer.close();
  }

  const clips = clipsFor(cells, clipFlag);
  const named = clips.length > 1;
  for (const clip of clips) if (clip.name !== '' && !SAFE_NAME.test(clip.name)) refuse(`${sheet}: the clip "${clip.name}" has a name that cannot be part of a file name: use letters, digits, - and _.`);

  const reviewDir = resolve(ref.dir, LAYOUT.review);
  const written: { kind: ReviewKind; file: string; width: number; height: number; rules: string[] }[] = [];
  const skipped: string[] = [];

  /** The sheet's cells as laid out in its atlas, each through `each`: one row per direction. */
  const wholeSheet = (each: (cell: Picture) => Picture): Picture => layColumn(cells.grid.map((cellsOfRow) => layRow(cellsOfRow.map(each), GAP)), GAP);

  /** Writes one image on its ground, enlarged, to `review/<sheet>.<kind>[.<clip>].png`. */
  const write = (kind: ReviewKind, picture: Picture, background: Rgb, clip = '', factor = zoom): void => {
    let finished: Picture;
    try {
      finished = enlarged(onBackground(picture, background), factor);
    } catch (err) {
      refuse(`${sheet}: the ${kind} image cannot be made: ${(err as Error).message}`);
    }
    const file = resolve(reviewDir, `${sheet}.${kind}${clip === '' ? '' : `.${clip}`}.png`);
    if (!file.startsWith(reviewDir + sep)) refuse(`${sheet}: the image would be written outside ${ref.rel}/${LAYOUT.review}/.`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, encodeIndexedPng(finished.buffer.width, finished.buffer.height, finished.buffer.data, finished.colors));
    written.push({ kind, file: relative(root, file).split(sep).join('/'), width: finished.buffer.width, height: finished.buffer.height, rules: rulesFor(kind, root) });
  };

  for (const kind of kinds) {
    switch (kind) {
      case 'gray': write(kind, wholeSheet(gray), ground); break;
      case 'silhouette': write(kind, wholeSheet((cell) => silhouette(cell, dark)), light); break;
      case 'flipped': write(kind, wholeSheet(flipped), ground); break;
      case 'one-to-one': write(kind, wholeSheet(oneToOne), ground, '', 1); break;
      case 'side-by-side': {
        if (!partner || !partnerCells) {
          skipped.push('side-by-side: the project has no other sheet to put it beside; pass --with <sheet> once it has one.');
          break;
        }
        write(kind, sideBySide(cells.grid[0][0], partnerCells.grid[0][0], GAP), ground);
        break;
      }
      case 'filmstrip':
        for (const clip of clips) {
          const { columns } = sequenceOf(clip, cells.atlas);
          write(kind, layColumn(cells.grid.map((cellsOfRow) => filmstrip(columns.map((column) => cellsOfRow[column]), GAP)), GAP), ground, named ? clip.name : '');
        }
        break;
      case 'onion-skin':
        for (const clip of clips) {
          const { columns, first } = sequenceOf(clip, cells.atlas);
          if (clip.columns.length < 2) {
            skipped.push(`onion-skin: ${clip.name === '' ? 'the sheet has' : `the clip "${clip.name}" has`} one frame, and there is no neighbour to put behind it.`);
            continue;
          }
          const strips = cells.grid.map((cellsOfRow) =>
            filmstrip(
              clip.columns.map((_, k) => {
                const at = first + k;
                const last = clip.columns.length - 1;
                // A neighbour is the next cell of the sequence (a still state at the end of a transition included), or the other end of a loop.
                const beforeColumn = at > 0 ? columns[at - 1] : clip.loop ? clip.columns[last] : undefined;
                const afterColumn = at < columns.length - 1 ? columns[at + 1] : clip.loop ? clip.columns[0] : undefined;
                return onionSkin(beforeColumn === undefined ? null : cellsOfRow[beforeColumn], cellsOfRow[columns[at]], afterColumn === undefined ? null : cellsOfRow[afterColumn], { before: dark, after: light });
              }),
              GAP,
            ),
          );
          write(kind, layColumn(strips, GAP), ground, named ? clip.name : '');
        }
        break;
    }
  }

  for (const image of written) {
    const ruleText = image.rules.length > 0 ? pc.gray(`  look at it with ${image.rules.join(', ')}`) : '';
    console.log(`${pc.green('Wrote')} ${image.file} ${pc.gray(`(${image.width}x${image.height} px, ${image.kind})`)}${ruleText}`);
  }
  for (const line of skipped) console.log(pc.yellow(`Left out: ${line}`));
  if (written.some((image) => image.rules.length > 0)) console.log(pc.gray('\nnpm run rules -- show <id> says what to ask of an image. They are looked at, not measured.'));
}
