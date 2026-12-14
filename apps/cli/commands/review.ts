/**
 * `npm run review -- <project> <sheet> [--with <sheet>] [--reference <png>] [--kind <kind>] [--clip <name>] [--zoom N] [--json]`: the review images of a sheet of any project (CHK-08,
 * D-26). They are made of the SAME render export writes (the project's render cache, apps/cli/render/project-sheets.ts), so what is looked at is
 * what ships, and they are written to `<project>/review/<sheet>.<kind>.png`, never to `assets/`. The command prints where it wrote each image and
 * which judgment rule asks what to look for in it, and nothing else: a judgment is made by the eyes of the person or the agent that looks, and is
 * never passed, failed or scored.
 *
 * The seven images (apps/cli/review/images.ts, on RGBA, so a sheet with soft edges and many colors reads as it ships): gray (value), silhouette
 * (shape), flipped (mirror), one-to-one (the pixels as exported), side by side (the sheet beside another one of its set), filmstrip (a clip's frames
 * in a row) and onion skin (each frame of a clip with the one before and the one after behind it). Every image sits on one flat gray ground, the middle
 * of the lock's darkest and lightest colors. The one-to-one image is never enlarged; every other is enlarged by the largest whole number from 1 to 4
 * at which neither side passes 4096 px, or by `--zoom`; an image that passes 4096 px even at 1 is left out, with its size and what narrows it.
 *
 * `--reference <png>` (D-03) lays the first cell of the sheet beside a real image of art, its clear margin cut and brought to the drawn height of the cell by a whole number, on the same
 * ground, into `review/<sheet>.reference.png`. The image is read only from inside the repository or the project, only as a PNG, and only up to 4096 px on a
 * side, all checked before anything is drawn or written (T-03-52). Alone it writes that one image; with `--kind` it adds it to that kind. `--json` prints one
 * document instead of the lines: the images, what was left out, and the two numbers SV-07 asks a reviewer to look at in each facing's silhouette (the solidity
 * and the width profile), which are looked at and never a pass or a fail.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import pc from 'picocolors';
import { REVIEW_KINDS, parseStyleLock, type AtlasDocument, type ReviewKind } from '@diorama/schema';
import { declaredPngSize, encodePng } from '../png.js';
import { findProject, listSheets, missingProject, LAYOUT } from '../project.js';
import { openProjectRenderer } from '../render/project-sheets.js';
import { SheetError } from '../render/backend.js';
import { loadRules } from '../rules.js';
import { clipsOfAtlas, type ClipView } from '../review/clips.js';
import {
  MAX_REVIEW_SIDE, ReviewSizeError, SHAPE_CUTOFF, WIDTH_BINS, crop, drawnBox, enlarged, extremes, filmstrip, fittingZoom, flipped, gray, layColumn, layRow, middleGray, oneToOne, onBackground, onionSkin, pictureOfPng,
  referenceScale, sideBySide, silhouette, solidity, widthProfile, type Picture, type Rgb,
} from '../review/images.js';

/** Throws an Error whose message is the whole report (the dispatcher prints it as `Error: ...` and exits 1). */
function refuse(message: string, hint?: string): never {
  throw new Error(hint ? `${message}\n${hint}` : message);
}

/** The most an image is enlarged when `--zoom` asks: a larger one is a typo. */
const MAX_ZOOM = 16;
/** The most an image is enlarged when `--zoom` does not ask: a cell of 64 px reads at 256 px, and a larger one is already big. */
const DEFAULT_MAX_ZOOM = 4;
/** Clear pixels between the cells of a strip, and between a sheet's rows. */
const GAP = 2;

/** A name that is safe in a file name: a clip is named by the sheet's own data, and that name becomes part of a path. */
const SAFE_NAME = /^[A-Za-z0-9_-]+$/;

/** What a sheet is made of, for the images: its cells by row (direction) and column (frame), the clips it declares and the atlas. */
interface Cells {
  grid: Picture[][];
  /** The name of each row of the grid (a facing), from the name of its first frame: `SW_0` is `SW`. */
  facings: string[];
  clips: ClipView[];
}

/** The picture of a rendered PNG, whatever its color type; a file that cannot be read is refused with the sheet's name. */
function readPicture(png: Uint8Array, what: string): Picture {
  try {
    return pictureOfPng(png);
  } catch (err) {
    refuse(`${what}: the image cannot be read as a PNG: ${(err as Error).message}`);
  }
}

/** The last whole number of a frame's name: `SW_3` and `frame_3` are frame 3. */
const frameNumberOf = (name: string, fallback: number): number => {
  const match = /(\d+)$/.exec(name);
  return match ? Number(match[1]) : fallback;
};

/** The cells of a drawn sheet, cut from the image pixels as exported, rows being its directions and columns its frames. */
function cellsOf(rendered: { pages: Uint8Array[]; atlas: AtlasDocument | null }, sheet: string): Cells {
  const whole = readPicture(rendered.pages[0], sheet);
  const atlas = rendered.atlas;
  if (atlas === null) return { grid: [[whole]], facings: ['cell'], clips: [] };
  const entries = Object.entries(atlas.frames);
  const columns = Math.max(...entries.map(([name], i) => frameNumberOf(name, i))) + 1;
  const grid: Picture[][] = [];
  const facings: string[] = [];
  for (const [i, [name, frame]] of entries.entries()) {
    if (![frame.x, frame.y, frame.width, frame.height].every(Number.isInteger)) refuse(`${sheet}: the frame ${name} does not sit on whole pixels.`);
    const column = frameNumberOf(name, i);
    const rowAt = Math.floor(i / columns);
    try {
      (grid[rowAt] ??= [])[column] = crop(whole, frame.x, frame.y, frame.width, frame.height);
      if (column === 0 || facings[rowAt] === undefined) facings[rowAt] = name.replace(/[_-]?\d+$/, '') || `row ${rowAt}`;
    } catch (err) {
      refuse(`${sheet}: the frame ${name} cannot be cut from the image: ${(err as Error).message}`);
    }
  }
  for (const [r, cells] of grid.entries()) {
    for (let c = 0; c < columns; c++) if (!cells[c]) refuse(`${sheet}: the sheet has no frame at row ${r}, column ${c}, so its rows cannot be laid out.`);
  }
  return { grid, facings, clips: clipsOfAtlas(atlas, columns) };
}

/** The colors of the project's lock, in the order of its palette; the lock is the project's own colors, so the images use no other. */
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

/** The clips a run makes strips of: the one named, or every clip the sheet declares, or the whole row of cells as one clip that does not loop. */
function clipsFor(cells: Cells, wanted: string | undefined, sheet: string): ClipView[] {
  const columns = cells.grid[0].length;
  const clips = wanted !== undefined ? cells.clips.filter((clip) => clip.name === wanted) : cells.clips;
  if (wanted !== undefined && clips.length === 0) refuse(`the sheet declares no clip "${wanted}".`, cells.clips.length > 0 ? `Its clips: ${cells.clips.map((clip) => clip.name).join(', ')}.` : 'It declares no clip: leave --clip out.');
  for (const clip of clips) {
    const past = clip.columns.find((column) => column >= columns);
    if (past !== undefined) refuse(`${sheet}: the clip "${clip.name}" plays column ${past}, and the sheet has ${columns} column${columns === 1 ? '' : 's'}.`);
  }
  if (clips.length > 0) return clips;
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

/** An image ready to be written: its kind, the clip it is of ('' for none) and its pixels, on the ground and enlarged. */
interface Finished {
  kind: ReviewKind;
  clip: string;
  picture: Picture;
  /** The file's name when it is not `<kind>[.<clip>]`: the reference image is `reference`, so it never overwrites the side-by-side of two sheets. */
  stem?: string;
  /** What was done to a reference to bring it to the cell's height, for the line that says where the image is. */
  note?: string;
}

/** The most a reference file may weigh, in bytes: the header check bounds the picture, this bounds what is read from the disk before it. */
const MAX_REFERENCE_BYTES = 32 * 1024 * 1024;

/**
 * The picture of the reference image the flag names (T-03-52). The file must be, after every symlink is followed, inside the repository or the project;
 * it must be a PNG and its header must declare at most `MAX_REVIEW_SIDE` px on a side, which is read before anything is inflated. Every refusal names
 * the flag and happens before the renderer starts, so nothing is drawn and nothing is written.
 */
function readReference(given: string, root: string, projectDir: string): Picture {
  if (given === '') refuse('--reference takes the path of a PNG inside the repository or the project.', 'npm run review -- <project> <sheet> --reference <png>');
  let file: string;
  let inside: string[];
  try {
    inside = [realpathSync(root), realpathSync(projectDir)];
    file = realpathSync(resolve(root, given));
  } catch {
    return refuse(`--reference: "${given}" is not a file that can be read.`, 'A relative path is read from the repository root, for example projects/<name>/ref/x.png.');
  }
  if (!inside.some((dir) => file.startsWith(dir + sep))) refuse(`--reference: "${given}" is outside the repository and the project, and a reference is read only from inside them.`, 'Copy the PNG into the project (its review/ folder is scratch) and name that copy.');
  const info = statSync(file);
  if (!info.isFile()) refuse(`--reference: "${given}" is not a file.`);
  if (info.size > MAX_REFERENCE_BYTES) refuse(`--reference: "${given}" is ${info.size} bytes, and a reference is at most ${MAX_REFERENCE_BYTES}.`);
  const bytes = readFileSync(file);
  const declared = declaredPngSize(bytes);
  if (declared === null) refuse(`--reference: "${given}" is not a PNG: a reference is a PNG file.`);
  if (declared.width > MAX_REVIEW_SIDE || declared.height > MAX_REVIEW_SIDE) refuse(`--reference: "${given}" is ${declared.width}x${declared.height} px, past ${MAX_REVIEW_SIDE} px on a side.`, 'Shrink the image before naming it.');
  return readPicture(bytes, `--reference "${given}"`);
}

/** What `--json` prints for the shape of one facing (SV-07): looked at, never judged. */
interface FacingShape {
  facing: string;
  solidity: number | null;
  widthProfile: number[];
}

export async function runReview(positionals: string[], flags: Record<string, string | true>): Promise<void> {
  const [name, sheetArg] = positionals;
  if (!name || !sheetArg) refuse('say which project and which sheet to look at.', 'npm run review -- <project> <sheet> [--with <sheet>] [--reference <png>] [--kind <kind>] [--clip <name>] [--zoom N] [--json]');
  const root = resolve(process.cwd());
  const ref = findProject(name, root);
  if (!ref) {
    const { message, hint } = missingProject(name, root);
    refuse(message, hint);
  }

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
  const referenceFlag = flags['reference'];
  if (referenceFlag === true) refuse('--reference takes the path of a PNG inside the repository or the project.', 'npm run review -- <project> <sheet> --reference <png>');
  // A reference is asked for alone: the seven images are what a run without it makes. With --kind it comes in addition to that kind.
  const kinds: readonly ReviewKind[] = kindFlag !== undefined ? [kindFlag as ReviewKind] : referenceFlag !== undefined ? [] : REVIEW_KINDS;

  const zoomFlag = flags['zoom'];
  if (zoomFlag === true) refuse('--zoom takes a whole number from 1 to 16.');
  const asked = zoomFlag === undefined ? undefined : Number(zoomFlag);
  if (asked !== undefined && (!Number.isInteger(asked) || asked < 1 || asked > MAX_ZOOM)) refuse(`--zoom is a whole number from 1 to ${MAX_ZOOM}, got "${String(zoomFlag)}".`);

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

  // Refused before the renderer starts, so a bad reference costs no browser and writes nothing.
  const reference = referenceFlag === undefined ? undefined : readReference(referenceFlag, root, ref.dir);

  const colors = lockColors(ref.dir, ref.rel);
  const { dark, light } = extremes(colors);
  const ground = middleGray(colors);

  const skipped: string[] = [];
  let partnerCells: Cells | undefined;
  const renderer = await openProjectRenderer(ref, root);
  let cells: Cells;
  try {
    const rendered = await renderer.render(`${sheet}.ts`);
    if (rendered.format !== 'png') refuse(`${sheet}: review images read PNG only, and ${ref.rel}/diorama.config.json exports ${rendered.format}.`);
    cells = cellsOf(rendered, sheet);
    if (partner !== undefined && kinds.includes('side-by-side')) {
      // A partner that cannot be drawn costs the side-by-side image only, not the others.
      try {
        const second = await renderer.render(`${partner}.ts`);
        if (second.format === 'png') partnerCells = cellsOf(second, partner);
        else skipped.push(`side-by-side: ${partner} is exported as ${second.format}, and review images read PNG only.`);
      } catch (err) {
        skipped.push(`side-by-side: ${partner} cannot be drawn to put it beside: ${(err as Error).message.split('\n')[0]}`);
      }
    }
  } catch (err) {
    if (err instanceof SheetError) refuse(err.message);
    throw err;
  } finally {
    await renderer.close();
  }

  const clips = clipsFor(cells, clipFlag, sheet);
  const named = clips.length > 1;
  for (const clip of clips) if (clip.name !== '' && !SAFE_NAME.test(clip.name)) refuse(`${sheet}: the clip "${clip.name}" has a name that cannot be part of a file name: use letters, digits, - and _.`);

  const reviewDir = resolve(ref.dir, LAYOUT.review);
  const finished: Finished[] = [];

  /** The sheet's cells as laid out in its atlas, each through `each`: one row per direction. */
  const wholeSheet = (each: (cell: Picture) => Picture): Picture => layColumn(cells.grid.map((cellsOfRow) => layRow(cellsOfRow.map(each), GAP)), GAP);

  /** What narrows an image that is too large: fewer frames of a clip, or a look at part of the sheet with the contact command. */
  const narrow = 'narrow it with --clip <name>, or look at part of the sheet with npm run contact -- <png> --rows <directions> --frames <frames>';

  /**
   * Puts one image on its ground and enlarges it: by `--zoom` when asked (refused, naming the size, when that passes the limit), else by the largest whole
   * number up to 4 that keeps both sides within the limit; the one-to-one image is never enlarged. An image that is too large even at 1 is left out.
   */
  const finish = (kind: ReviewKind, picture: Picture, clip = '', extra: { stem?: string; note?: string } = {}): void => {
    const on = onBackground(picture, ground);
    const label = extra.stem === 'reference' ? 'reference' : clip === '' ? kind : `${kind} of the clip "${clip}"`;
    const factor = kind === 'one-to-one' ? 1 : asked ?? fittingZoom(on.width, on.height, DEFAULT_MAX_ZOOM);
    if (factor === 0 || on.width > MAX_REVIEW_SIDE || on.height > MAX_REVIEW_SIDE) {
      skipped.push(`${label}: the image would be ${on.width}x${on.height} px, past ${MAX_REVIEW_SIDE} px on a side even at 1; ${narrow}.`);
      return;
    }
    if (on.width * factor > MAX_REVIEW_SIDE || on.height * factor > MAX_REVIEW_SIDE) {
      refuse(`--zoom ${factor} would make the ${label} image ${on.width * factor}x${on.height * factor} px, past ${MAX_REVIEW_SIDE} px on a side.`, `At 1 it is ${on.width}x${on.height} px: use a smaller --zoom, or ${narrow}.`);
    }
    finished.push({ kind, clip, picture: enlarged(on, factor), ...extra });
  };

  /** Makes one image; a laid-out picture past the limit is left out with its size instead of failing the others. */
  const attempt = (kind: ReviewKind, make: () => Picture, clip = '', extra: { stem?: string; note?: string } = {}): void => {
    try {
      finish(kind, make(), clip, extra);
    } catch (err) {
      if (!(err instanceof ReviewSizeError)) throw err;
      skipped.push(`${extra.stem === 'reference' ? 'reference' : clip === '' ? kind : `${kind} of the clip "${clip}"`}: the image would be ${err.width}x${err.height} px, past ${MAX_REVIEW_SIDE} px on a side even at 1; ${narrow}.`);
    }
  };

  for (const kind of kinds) {
    switch (kind) {
      case 'gray': attempt(kind, () => wholeSheet(gray)); break;
      case 'silhouette': attempt(kind, () => wholeSheet((cell) => silhouette(cell, dark))); break;
      case 'flipped': attempt(kind, () => wholeSheet(flipped)); break;
      case 'one-to-one': attempt(kind, () => wholeSheet(oneToOne)); break;
      case 'side-by-side': {
        if (partnerCells) {
          const beside = partnerCells;
          attempt(kind, () => sideBySide(cells.grid[0][0], beside.grid[0][0], GAP));
        } else if (!partner) skipped.push('side-by-side: the project has no other sheet to put it beside; pass --with <sheet> once it has one.');
        break;
      }
      case 'filmstrip':
        for (const clip of clips) attempt(kind, () => layColumn(cells.grid.map((cellsOfRow) => filmstrip(clip.columns.map((column) => cellsOfRow[column]), GAP)), GAP), named ? clip.name : '');
        break;
      case 'onion-skin':
        for (const clip of clips) {
          if (clip.columns.length < 2) {
            skipped.push(`onion-skin: ${clip.name === '' ? 'the sheet has' : `the clip "${clip.name}" has`} one frame, and there is no neighbour to put behind it.`);
            continue;
          }
          const last = clip.columns.length - 1;
          attempt(kind, () => layColumn(cells.grid.map((cellsOfRow) =>
            filmstrip(
              clip.columns.map((column, k) => {
                // A neighbour is the next cell of the clip, or the other end of a loop; a clip that does not loop has none before its first frame or after its last.
                const before = k > 0 ? clip.columns[k - 1] : clip.loop ? clip.columns[last] : undefined;
                const after = k < last ? clip.columns[k + 1] : clip.loop ? clip.columns[0] : undefined;
                return onionSkin(before === undefined ? null : cellsOfRow[before], cellsOfRow[column], after === undefined ? null : cellsOfRow[after], { before: dark, after: light });
              }),
              GAP,
            ),
          ), GAP), named ? clip.name : '');
        }
        break;
    }
  }

  if (reference) {
    // The first cell of the sheet beside the reference at the height of that cell, bottoms on one line: the same ground, the same whole-number enlarging.
    // A real image has a margin of its own (a tile or a prop on a canvas much larger than the art), so what is matched is the DRAWN height of each: the
    // reference without its clear margin is brought to the drawn height of the cell, which the cell is shown whole, as exported.
    const first = cells.grid[0][0];
    const box = drawnBox(reference);
    if (box === null) refuse('--reference: the image has nothing drawn in it: every pixel is clear.');
    const cellBox = drawnBox(first);
    const scaled = referenceScale(crop(reference, box.x, box.y, box.width, box.height), cellBox === null ? first.height : cellBox.height);
    const note = scaled.direction === 'as is' ? 'the reference as it is, without its clear margin' : `the reference without its clear margin, ${scaled.direction} ${scaled.factor} times`;
    attempt('side-by-side', () => sideBySide(first, scaled.picture, GAP), '', { stem: 'reference', note });
  }

  // Nothing is written before every image is made, so a refused --zoom leaves review/ as it was.
  const written: { kind: ReviewKind; file: string; width: number; height: number; rules: string[]; note?: string }[] = [];
  const rulesOf = new Map<ReviewKind, string[]>();
  for (const { kind, clip, picture, stem, note } of finished) {
    const file = resolve(reviewDir, `${sheet}.${stem ?? `${kind}${clip === '' ? '' : `.${clip}`}`}.png`);
    if (!file.startsWith(reviewDir + sep)) refuse(`${sheet}: the image would be written outside ${ref.rel}/${LAYOUT.review}/.`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, encodePng(picture.width, picture.height, Buffer.from(picture.data.buffer, picture.data.byteOffset, picture.data.byteLength)));
    if (!rulesOf.has(kind)) rulesOf.set(kind, rulesFor(kind, root));
    written.push({ kind, file: relative(root, file).split(sep).join('/'), width: picture.width, height: picture.height, rules: rulesOf.get(kind) ?? [], ...(note === undefined ? {} : { note }) });
  }

  // SV-07: the two numbers of each facing's silhouette, measured on the cell as exported (its first frame), not on the enlarged image.
  const shape: FacingShape[] = cells.grid.map((row, i) => ({ facing: cells.facings[i] ?? `row ${i}`, solidity: solidity(row[0]), widthProfile: widthProfile(row[0], WIDTH_BINS) }));

  if (flags['json'] !== undefined) {
    console.log(JSON.stringify({
      sheet,
      images: written,
      leftOut: skipped,
      shape: { cutoff: SHAPE_CUTOFF, bins: WIDTH_BINS, facings: shape },
    }, null, 2));
    return;
  }

  for (const image of written) {
    const ruleText = image.rules.length > 0 ? pc.gray(`  look at it with ${image.rules.join(', ')}`) : '';
    console.log(`${pc.green('Wrote')} ${image.file} ${pc.gray(`(${image.width}x${image.height} px, ${image.kind}${image.note === undefined ? '' : `, ${image.note}`})`)}${ruleText}`);
    if (image.kind === 'silhouette') for (const facing of shape) console.log(pc.gray(`  ${facing.facing}: solidity ${facing.solidity === null ? '-' : facing.solidity.toFixed(3)}, width by eighths of the height ${facing.widthProfile.map((w) => w.toFixed(2)).join(' ')}`));
  }
  for (const line of skipped) console.log(pc.yellow(`Left out: ${line}`));
  if (written.some((image) => image.rules.length > 0)) console.log(pc.gray('\nnpm run rules -- show <id> says what to ask of an image. They are looked at, not measured.'));
}
