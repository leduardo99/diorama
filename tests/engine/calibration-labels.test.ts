/**
 * The real calibration art (D-06, D-27, D-36): every `tests/calibration/<direction>/real/labels.json` parses with the labels schema,
 * lists each image of its folder exactly once, carries a permitted licence, a source and an author, names a pack that LICENCES.md
 * documents, and stays within the size caps. Art from a commercial game must never get in, so a licence outside the permitted list fails.
 * The bad cases run on a small folder written under the OS temp directory.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CALIBRATION_LICENCES, parseCalibrationLabels, type CalibrationItem } from '@diorama/schema';

console.log('🧪 Checking the real calibration art ...\n');

const ROOT = resolve('tests/calibration');
const LICENCES = join(ROOT, 'LICENCES.md');
/** The biggest image stored: 512 KB, and 2048 px on a side. */
const MAX_BYTES = 512 * 1024;
const MAX_SIDE = 2048;
/** The only chunks an image keeps: what a decoder needs, so no text, no time, no profile. */
const KEPT_CHUNKS = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface PngFacts {
  width: number;
  height: number;
  chunks: string[];
}

/** Reads the size and the chunk names of a PNG from its bytes, or says why it is not one. */
function pngFacts(bytes: Buffer): PngFacts | string {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE)) return 'not a PNG file';
  const chunks: string[] = [];
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(pos);
    chunks.push(bytes.toString('latin1', pos + 4, pos + 8));
    pos += 12 + length;
  }
  if (chunks[0] !== 'IHDR') return 'the first chunk is not IHDR';
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), chunks };
}

/** Every problem of one `real/` folder, as text; an empty list means the folder is sound. */
function problems(dir: string, licences: string): string[] {
  const out: string[] = [];
  const labelsPath = join(dir, 'labels.json');
  if (!existsSync(labelsPath)) return [`${dir}: labels.json is missing`];
  const parsed = parseCalibrationLabels(readFileSync(labelsPath, 'utf8'), labelsPath);
  if (!parsed.ok) return parsed.lines;

  const items: CalibrationItem[] = parsed.value.items;
  const listed = new Map<string, number>();
  for (const item of items) listed.set(item.file, (listed.get(item.file) ?? 0) + 1);
  for (const [file, count] of listed) if (count > 1) out.push(`${file} is listed ${count} times`);

  const onDisk = readdirSync(dir).filter(name => name.toLowerCase().endsWith('.png'));
  for (const file of onDisk) if (!listed.has(file)) out.push(`${file} is not listed in labels.json`);

  for (const item of items) {
    if (!onDisk.includes(item.file)) {
      out.push(`${item.file} is listed but does not exist`);
      continue;
    }
    if (!(CALIBRATION_LICENCES as readonly string[]).includes(item.licence)) out.push(`${item.file} has the licence "${item.licence}", which is not one of ${CALIBRATION_LICENCES.join(', ')}`);
    if (item.pack === undefined) out.push(`${item.file} names no pack`);
    else if (!licences.includes(`\n## ${item.pack}\n`)) out.push(`${item.file}: the pack "${item.pack}" has no section in LICENCES.md`);

    const path = join(dir, item.file);
    const size = statSync(path).size;
    if (size > MAX_BYTES) out.push(`${item.file} is ${size} bytes, over the ${MAX_BYTES} cap`);
    const facts = pngFacts(readFileSync(path));
    if (typeof facts === 'string') {
      out.push(`${item.file}: ${facts}`);
      continue;
    }
    if (facts.width > MAX_SIDE || facts.height > MAX_SIDE) out.push(`${item.file} is ${facts.width}x${facts.height}, over ${MAX_SIDE} px on a side`);
    const extra = facts.chunks.filter(name => !KEPT_CHUNKS.has(name));
    if (extra.length) out.push(`${item.file} keeps metadata chunks (${extra.join(', ')}): copy it with only IHDR, PLTE, tRNS, IDAT and IEND`);
  }
  return out;
}

// Test 1, 2 and 3 on the real folders.
const licenceText = `\n${readFileSync(LICENCES, 'utf8')}`;
const realDirs = readdirSync(ROOT, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => join(ROOT, entry.name, 'real'))
  .filter(dir => existsSync(dir));
assert.ok(realDirs.length > 0, 'at least one tests/calibration/<direction>/real folder exists');
let images = 0;
for (const dir of realDirs) {
  assert.deepEqual(problems(dir, licenceText), [], `${dir} is sound`);
  images += readdirSync(dir).filter(name => name.endsWith('.png')).length;
}
console.log(`  ${realDirs.length} real folder(s), ${images} image(s) listed with a permitted licence, a pack and a source`);

// The bad cases: each break is found, on a small folder of its own.
const tmp = mkdtempSync(join(tmpdir(), 'diorama-calibration-'));
try {
  const good = readFileSync(join(realDirs[0], readdirSync(realDirs[0]).find(name => name.endsWith('.png'))!));
  const item = { file: 'a.png', label: 'good', finish: 'volume', source: 'https://example.com/pack', author: 'Someone', licence: 'CC0-1.0', pack: 'Pack A', use: ['calibration'] };
  const docs = '\n## Pack A\n\nCC0.\n';
  let n = 0;
  /** Writes a folder with the given items and files, and returns its problems. */
  const run = (items: unknown[], files: Record<string, Buffer>, licenceDoc = docs): string[] => {
    const dir = join(tmp, `case-${n++}`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'labels.json'), JSON.stringify({ version: 1, items }));
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
    return problems(dir, licenceDoc);
  };

  assert.deepEqual(run([item], { 'a.png': good }), [], 'the plain folder is sound');
  assert.ok(run([item], { 'a.png': good, 'b.png': good }).some(line => line.includes('b.png is not listed')), 'an unlisted image fails');
  assert.ok(run([item], {}).some(line => line.includes('listed but does not exist')), 'a listed file that is missing fails');
  assert.ok(run([item, item], { 'a.png': good }).some(line => line.includes('listed 2 times')), 'an image listed twice fails');
  assert.ok(run([{ ...item, licence: 'CC-BY-4.0' }], { 'a.png': good }).some(line => line.includes('not one of')), 'a licence outside the list fails');
  assert.ok(run([{ ...item, licence: 'all-rights-reserved' }], { 'a.png': good }).some(line => line.includes('not one of')), 'art that is not free to store fails');
  assert.ok(run([{ ...item, pack: 'Pack Z' }], { 'a.png': good }).some(line => line.includes('has no section in LICENCES.md')), 'a pack with no licence section fails');
  assert.ok(run([{ ...item, pack: undefined }], { 'a.png': good }).some(line => line.includes('names no pack')), 'an item without a pack fails');
  assert.ok(run([{ ...item, source: undefined }], { 'a.png': good }).length > 0, 'a missing source fails');
  assert.ok(run([{ ...item, source: 'not a url' }], { 'a.png': good }).length > 0, 'a source that is not a URL fails');
  assert.ok(run([{ ...item, author: '' }], { 'a.png': good }).length > 0, 'an empty author fails');
  assert.ok(run([{ ...item, finish: 'painted' }], { 'a.png': good }).length > 0, 'a finish Diorama does not have fails');
  assert.ok(run([{ ...item, label: 'bad' }], { 'a.png': good }).length > 0, 'a bad image without a defect fails');
  assert.ok(run([{ ...item, defect: 'banding' }], { 'a.png': good }).length > 0, 'a good image with a defect fails');
  assert.deepEqual(run([{ ...item, label: 'bad', defect: 'banding' }], { 'a.png': good }), [], 'a bad image with its defect is sound');
  assert.ok(run([{ ...item, extra: 1 }], { 'a.png': good }).length > 0, 'an unknown field fails');
  assert.ok(run([item], { 'a.png': Buffer.from('not an image') }).some(line => line.includes('not a PNG')), 'a file that is not a PNG fails');
  assert.ok(run([item], { 'a.png': Buffer.concat([good, Buffer.alloc(MAX_BYTES + 1)]) }).some(line => line.includes('over the')), 'an image over the byte cap fails');

  // A 2049 px wide image: the header alone says so, so the cap is read without decoding.
  const wide = Buffer.from(good);
  wide.writeUInt32BE(MAX_SIDE + 1, 16);
  assert.ok(run([item], { 'a.png': wide }).some(line => line.includes('px on a side')), 'an image over the side cap fails');

  // A text chunk before the end: metadata must be gone.
  const text = Buffer.from('tEXtAuthor\0Someone', 'latin1');
  const chunk = Buffer.alloc(12 + text.length - 4);
  chunk.writeUInt32BE(text.length - 4, 0);
  text.copy(chunk, 4);
  const end = good.length - 12;
  const withText = Buffer.concat([good.subarray(0, end), chunk, good.subarray(end)]);
  assert.ok(run([item], { 'a.png': withText }).some(line => line.includes('metadata chunks (tEXt)')), 'a metadata chunk fails');

  assert.ok(run([item], { 'a.png': good }, '\n## Another pack\n').some(line => line.includes('no section in LICENCES.md')), 'LICENCES.md without the pack fails');
  assert.deepEqual(problems(join(tmp, 'nothing-here'), docs), [`${join(tmp, 'nothing-here')}: labels.json is missing`], 'a folder with no labels file is reported');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log('\n✨ Calibration labels tests passed.\n');
