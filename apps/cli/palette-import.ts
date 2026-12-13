/**
 * Palette import (D-05): reads a palette from the files artists trade them in (`.hex`, `.gpl`, a PNG of swatches) and proposes
 * ramps for it, so a project can start from its own colors. The proposal is a report to read and confirm: it orders and groups
 * the colors it was given and says what does not close, and it never invents, drops or changes one.
 *
 * Everything here is pure: bytes and text in, a report out. `apps/cli/commands/palette.ts` reads the files and writes a lock.
 * The report's shape is `paletteImportSchema` (@diorama/schema).
 */

import { hexToOklab, type Oklab } from '@diorama/core';
import { badRampSteps, nearPairs } from '@diorama/pixel';
import type { PaletteImport, PaletteNote } from '@diorama/schema';
import { decodePng, declaredPngSize } from './png.js';

// The two thresholds below are assumptions to revisit with real palettes: no source fixes where gray ends or how far apart two hues of a
// ramp may sit. The other two rules the notes speak of, a ramp that gets lighter at every step (CL-02) and two colors too close to tell
// apart (CL-04), are decided by the checks of @diorama/pixel, which read their thresholds from the rules, so this file holds neither number.

/** A color whose OKLab chroma is below this reads as gray, and joins the neutral ramp. */
export const NEUTRAL_CHROMA = 0.02;
/** Hues whose neighbours sit within this many degrees (going around the wheel) belong to one ramp. */
export const HUE_STEP_DEGREES = 25;

/** A palette has no more colors than this: a bigger one is a picture, not a palette. */
export const MAX_COLORS = 256;
/** A ramp shorter than this has nothing to shade with; one longer than `MAX_RAMP` is probably two ramps. */
export const MIN_RAMP = 2;
export const MAX_RAMP = 9;

const tooMany = (what: string) => new Error(`${what} has more than ${MAX_COLORS} colors: that is a picture, not a palette.`);

/** The colors of a `.hex` file: one `rrggbb` per line (a leading `#` is accepted), blank lines skipped. Throws with the line. */
export function parseHexPalette(text: string): string[] {
  const colors: string[] = [];
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    const item = line.trim();
    if (item === '') return;
    if (!/^#?[0-9a-fA-F]{6}$/.test(item)) throw new Error(`line ${index + 1}: "${line.trim().slice(0, 40)}" is not six hex digits such as b88d6e.`);
    colors.push(`#${item.replace('#', '').toLowerCase()}`);
    if (colors.length > MAX_COLORS) throw tooMany('the file');
  });
  if (colors.length === 0) throw new Error('the file has no colors: one rrggbb per line.');
  return colors;
}

/** The colors of a GIMP palette (`.gpl`): the `GIMP Palette` line, then `Name:`, `Columns:`, `#` comments and `R G B  Name` rows. */
export function parseGplPalette(text: string): string[] {
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first < 0 || lines[first].trim() !== 'GIMP Palette') throw new Error('line 1: a GIMP palette starts with the line "GIMP Palette".');
  const colors: string[] = [];
  for (let i = first + 1; i < lines.length; i++) {
    const item = lines[i].trim();
    if (item === '' || item.startsWith('#') || /^(Name|Columns)\s*:/.test(item)) continue;
    const row = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s+.*)?$/.exec(item);
    if (!row || [row[1], row[2], row[3]].some((channel) => Number(channel) > 255)) throw new Error(`line ${i + 1}: "${item.slice(0, 40)}" is not a row of three channels from 0 to 255 such as "184 141 110  Skin".`);
    colors.push(`#${[row[1], row[2], row[3]].map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`);
    if (colors.length > MAX_COLORS) throw tooMany('the file');
  }
  if (colors.length === 0) throw new Error('the file has no colors: rows of "R G B  Name" under the header.');
  return colors;
}

/** A swatch file is small: a picture with more pixels than this (2048 x 2048) is refused before it is decoded. */
const MAX_SWATCH_PIXELS = 1 << 22;

/** The distinct opaque colors of a PNG in raster order. A picture with more than 256 of them is refused as not a swatch file. */
export function swatchesFromPng(bytes: Buffer): string[] {
  // The header comes first in a PNG: a small file that declares a huge picture is refused before anything is inflated.
  const declared = declaredPngSize(bytes);
  if (declared && declared.width * declared.height > MAX_SWATCH_PIXELS) throw new Error(`the picture is ${declared.width}x${declared.height}: that is a picture, not a palette (swatch files are at most ${MAX_SWATCH_PIXELS} pixels).`);
  const image = decodePng(bytes);
  const seen = new Set<number>();
  const colors: string[] = [];
  for (let i = 0; i < image.width * image.height; i++) {
    const at = i * image.channels;
    if (image.channels === 4 && image.pixels[at + 3] !== 255) continue;
    const value = (image.pixels[at] << 16) | (image.pixels[at + 1] << 8) | image.pixels[at + 2];
    if (seen.has(value)) continue;
    seen.add(value);
    colors.push(`#${value.toString(16).padStart(6, '0')}`);
    if (colors.length > MAX_COLORS) throw tooMany('the picture');
  }
  if (colors.length === 0) throw new Error('the picture has no opaque pixel.');
  return colors;
}

interface Entry {
  hex: string;
  lab: Oklab;
  chroma: number;
  hue: number;
}

const byLightness = (a: Entry, b: Entry) => a.lab.L - b.lab.L || (a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0);

/**
 * Proposes ramps for a palette: grays (chroma below `NEUTRAL_CHROMA`) together as `neutral`, the rest grouped by hue and named
 * `hueNNN` (the group's mean hue in whole degrees, zero-padded, and a letter when two share it), each ramp ordered dark to
 * light in OKLab with the hex string breaking a tie. The notes say what does not close: a ramp that does not get lighter at a step
 * (CL-02), two colors a viewer could not tell apart (CL-04), a ramp shorter than 2 or longer than 9. The first two are the findings
 * of the CL-02 and CL-04 checks run on the proposal read as a lock, so the rule is computed in one place. The same colors always give the same report, and
 * the colors of the ramps are the colors given, each once.
 */
export function proposeRamps(colors: readonly string[]): PaletteImport {
  const notes: PaletteNote[] = [];
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const color of colors) {
    const hex = color.trim().toLowerCase();
    const lab = hexToOklab(hex);
    const full = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
    if (seen.has(full)) {
      notes.push({ kind: 'near-duplicate', colors: [full], detail: `${full} is listed more than once; it is kept once.` });
      continue;
    }
    seen.add(full);
    const hue = (Math.atan2(lab.b, lab.a) * 180) / Math.PI;
    entries.push({ hex: full, lab, chroma: Math.hypot(lab.a, lab.b), hue: hue < 0 ? hue + 360 : hue });
  }

  const groups: { name: string; members: Entry[] }[] = [];
  const grays = entries.filter((entry) => entry.chroma < NEUTRAL_CHROMA);
  if (grays.length > 0) groups.push({ name: 'neutral', members: grays });

  // The rest by hue, around the wheel from just after its largest gap, so a ramp is never cut where the numbers wrap.
  const tinted = entries.filter((entry) => entry.chroma >= NEUTRAL_CHROMA).sort((a, b) => a.hue - b.hue || (a.hex < b.hex ? -1 : 1));
  if (tinted.length > 0) {
    let start = 0;
    let widest = -1;
    tinted.forEach((entry, i) => {
      const gap = i === 0 ? entry.hue - tinted[tinted.length - 1].hue + 360 : entry.hue - tinted[i - 1].hue;
      if (gap > widest) {
        widest = gap;
        start = i;
      }
    });
    const walk = [...tinted.slice(start), ...tinted.slice(0, start)];
    const unwrapped = (entry: Entry) => (entry.hue < walk[0].hue ? entry.hue + 360 : entry.hue);
    const clusters: Entry[][] = [[walk[0]]];
    for (let i = 1; i < walk.length; i++) {
      if (unwrapped(walk[i]) - unwrapped(walk[i - 1]) <= HUE_STEP_DEGREES) clusters[clusters.length - 1].push(walk[i]);
      else clusters.push([walk[i]]);
    }
    const named = clusters.map((members) => {
      const mean = members.reduce((sum, entry) => sum + unwrapped(entry), 0) / members.length;
      const degrees = Math.round(((mean % 360) + 360) % 360) % 360;
      return { base: `hue${String(degrees).padStart(3, '0')}`, members };
    });
    const sharing = (base: string) => named.filter((cluster) => cluster.base === base).length;
    const used = new Map<string, number>();
    for (const cluster of named) {
      const index = used.get(cluster.base) ?? 0;
      used.set(cluster.base, index + 1);
      groups.push({ name: sharing(cluster.base) > 1 ? `${cluster.base}${String.fromCharCode(97 + index)}` : cluster.base, members: cluster.members });
    }
  }

  const ramps = groups.map(({ name, members }) => {
    const ordered = [...members].sort(byLightness);
    if (ordered.length < MIN_RAMP || ordered.length > MAX_RAMP) {
      notes.push({ kind: 'ramp-length', colors: ordered.map((entry) => entry.hex), ramp: name, detail: `${name} has ${ordered.length} color${ordered.length === 1 ? '' : 's'}: a ramp has ${MIN_RAMP} to ${MAX_RAMP}.` });
    }
    return { name, tokens: ordered.map((entry) => entry.hex) };
  });

  // The two color rules, decided by their checks on the proposal read as a lock: the same function the project's own `check` runs on its lock.
  const { tokens, ramps: lockRamps } = tokensOfProposal({ colors: entries.map((entry) => entry.hex), ramps, notes: [] });
  const lock = { palette: { tokens, ramps: lockRamps } };
  const hexOf = (token: string): string => tokens[token];
  for (const step of badRampSteps(lock)) {
    notes.push({ kind: 'equal-lightness', colors: [hexOf(step.from.token), hexOf(step.to.token)], ramp: step.ramp, detail: `${step.from.hex} and ${step.to.hex} do not get lighter in ${step.ramp}: a ramp should get lighter at every step (CL-02).` });
  }
  for (const pair of nearPairs(lock)) {
    notes.push({ kind: 'near-duplicate', colors: [pair.a.hex, pair.b.hex], distance: pair.distance, detail: `${pair.a.hex} and ${pair.b.hex} are ${pair.distance.toFixed(4)} apart in OKLab: a viewer could not tell them apart (CL-04).` });
  }

  return { colors: entries.map((entry) => entry.hex), ramps, notes };
}

/** The lock's names for a proposal: each color of the ramp `name` is the token `<name>.<step>`, steps from 0 (darkest) up. */
export function tokensOfProposal(proposal: PaletteImport): { tokens: Record<string, string>; ramps: Record<string, string[]> } {
  const tokens: Record<string, string> = {};
  const ramps: Record<string, string[]> = {};
  for (const ramp of proposal.ramps) {
    ramps[ramp.name] = ramp.tokens.map((hex, step) => {
      const name = `${ramp.name}.${step}`;
      tokens[name] = hex;
      return name;
    });
  }
  return { tokens, ramps };
}
