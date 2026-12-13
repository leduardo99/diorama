/**
 * The palette upload of the New project tab (`POST /__api/palette-upload`, apps/server/src/palette-upload.ts, D-28): a file that
 * parses is stored by the hash of its bytes and answers the ramps proposed for it; a file that is too big, of another type or
 * that does not parse is a 400 with a code and leaves nothing on disk. The stored name is the only form of an upload a
 * `new-project` job takes, and a job built from it, run for real in a temporary repository, makes a pixel project whose lock has
 * the palette's colors.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PALETTE_UPLOAD_MAX_BYTES, PALETTE_UPLOAD_NAME, paletteImportSchema, parseStyleLock } from '@diorama/schema';
import { API_ROUTES, createApp, type CommandRunner } from '../../apps/server/src/app';
import { encodePng } from '../../apps/cli/png';

console.log('🧪 Checking the palette upload of the New project tab ...\n');

const REPO = resolve('.');
const root = mkdtempSync(join(tmpdir(), 'diorama-palette-upload-'));
mkdirSync(join(root, 'projects'));
cpSync(join(REPO, 'templates'), join(root, 'templates'), { recursive: true });

// The command runner of the e2e part: the real CLI, in the temporary repository (the scripts are the repository's own).
const run: CommandRunner = (args, options) => {
  const done = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve(REPO, args[0]), ...args.slice(1)], {
    cwd: options.cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined },
  });
  return Promise.resolve({ ok: done.status === 0, output: `${done.stdout}${done.stderr}`.trim() });
};
const app = createApp({ root, run });

const post = (body: unknown) => app.request('/__api/palette-upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const upload = (name: string, bytes: string | Buffer) => post({ name, content: Buffer.from(bytes).toString('base64') });
const stored = () => (existsSync(join(root, '.diorama', 'uploads')) ? readdirSync(join(root, '.diorama', 'uploads')) : []);

const COLORS = ['101018', '3a3a4a', '8a8a9a', 'f0f0f8', '5a1a1a', 'a03030', 'e06060', '1a2a5a', '3050a0', '6090e0'];
const rgb = (c: string): [number, number, number] => [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
const gpl = `GIMP Palette\nName: mine\n#\n${COLORS.map((c) => `${rgb(c).join(' ')}  c${c}`).join('\n')}\n`;
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

try {
  assert.ok((API_ROUTES as readonly string[]).includes('/__api/palette-upload'), 'the route is mounted with the others');
  assert.equal((await app.request('/__api/palette-upload')).status, 405, 'a read of the route is refused: it only takes POST');

  // Test 4: a .gpl parses, is stored under the hash of its bytes, and answers the proposal.
  {
    const res = await upload('My Colors.GPL', gpl);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; upload: string; proposal: unknown };
    assert.equal(body.upload, `${sha(gpl)}.gpl`, 'the name is the hash of the bytes, with the extension in lowercase');
    assert.ok(PALETTE_UPLOAD_NAME.test(body.upload), 'and it is the form a job accepts');
    assert.ok(!JSON.stringify(body).includes('My Colors'), 'the name the person gave the file is never answered');
    const proposal = paletteImportSchema.parse(body.proposal);
    assert.deepEqual([...proposal.ramps.flatMap((ramp) => ramp.tokens)].sort(), COLORS.map((c) => `#${c}`).sort(), 'no color added or dropped');
    assert.deepEqual(stored(), [body.upload], 'the file is stored');
    assert.equal(readFileSync(join(root, '.diorama', 'uploads', body.upload), 'utf8'), gpl, 'byte for byte');
    const again = (await (await upload('other-name.gpl', gpl)).json()) as { upload: string };
    assert.equal(again.upload, body.upload, 'the same content is the same name, whatever the file is called');
    assert.deepEqual(stored(), [body.upload], 'and nothing is stored twice');
  }

  // .hex and PNG swatches read too, and give the same colors.
  {
    const hex = await (await upload('c.hex', `${COLORS.join('\n')}\n`)).json() as { upload: string; proposal: { colors: string[] } };
    assert.match(hex.upload, /\.hex$/);
    const png = await (await upload('c.png', encodePng(COLORS.length, 1, Buffer.concat(COLORS.map((c) => Buffer.from([...rgb(c), 255])))))).json() as { upload: string; proposal: { colors: string[] } };
    assert.match(png.upload, /\.png$/);
    assert.deepEqual([...hex.proposal.colors].sort(), COLORS.map((c) => `#${c}`).sort());
    assert.deepEqual([...png.proposal.colors].sort(), [...hex.proposal.colors].sort(), 'a PNG of swatches gives the colors of the .hex');
  }

  // Test 5: every refusal is a 400 with a code, and nothing more is stored.
  const before = stored();
  const refused = async (what: string, res: Response, code: string) => {
    assert.equal(res.status, 400, `${what}: a 400`);
    const body = (await res.json()) as { ok: boolean; code: string; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.code, code, `${what}: ${body.code}`);
    assert.ok(body.error.length > 0, `${what}: it says why`);
    assert.deepEqual(stored(), before, `${what}: nothing is stored`);
  };
  await refused('over 1 MB decoded', await upload('big.hex', `${'abcdef\n'.repeat(Math.ceil(PALETTE_UPLOAD_MAX_BYTES / 7) + 1)}`), 'palette.too-large');
  await refused('far over 1 MB as base64', await post({ name: 'big.hex', content: 'A'.repeat(PALETTE_UPLOAD_MAX_BYTES * 2) }), 'palette.too-large');
  await refused('another extension', await upload('colors.txt', gpl), 'palette.bad-type');
  await refused('no extension', await upload('colors', gpl), 'palette.bad-type');
  await refused('a name that only ends like one', await upload('gpl', gpl), 'palette.bad-type');
  await refused('a .gpl that does not parse', await upload('c.gpl', 'not a palette\n'), 'palette.bad-content');
  await refused('a .hex that does not parse', await upload('c.hex', 'zzzzzz\n'), 'palette.bad-content');
  await refused('an empty file', await upload('c.hex', ''), 'palette.bad-content');
  await refused('a .png that is not a picture', await upload('c.png', 'not a picture'), 'palette.bad-content');
  const many: Buffer[] = [];
  for (let i = 0; i < 300; i++) many.push(Buffer.from([i % 256, Math.floor(i / 256) * 40, (i * 7) % 256, 255]));
  await refused('a PNG with more than 256 colors', await upload('c.png', encodePng(300, 1, Buffer.concat(many))), 'palette.too-many-colors');
  assert.ok(!existsSync(join(root, '.diorama', 'uploads', 'x')), 'no stray file');
  // A body that is no upload at all is the schema's refusal: a 400 too, before any file is looked at.
  for (const [what, body] of [['no content', { name: 'c.gpl' }], ['an unknown field', { name: 'c.gpl', content: '', path: '../x' }], ['content that is not base64', { name: 'c.gpl', content: '!!not base64!!' }], ['not JSON', '{']] as const) {
    const res = await post(body);
    assert.equal(res.status, 400, `${what}: a 400`);
    assert.match(((await res.json()) as { code: string }).code, /^schema\./, `${what}: a schema code`);
  }
  assert.equal((await app.request('/__api/palette-upload', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 400, 'a form post (not JSON) is refused');
  assert.deepEqual(stored(), before, 'a refusal leaves no trace');

  // The job takes the stored name and nothing else.
  const bad = await app.request('/__api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'new-project', name: 'zz-bad', direction: 'pixel', palette: '../../etc/passwd' }) });
  assert.equal(bad.status, 400, 'a palette that is a path is no job');
  assert.equal(readdirSync(join(root, 'projects')).length, 0, 'and creates nothing');

  // Test 3: the job of the tab, run for real: a pixel project with the size's lock and the palette's colors.
  {
    const { upload: name } = (await (await upload('mine.gpl', gpl)).json()) as { upload: string };
    const res = await app.request('/__api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'new-project', name: 'zz-pixel', style: false, direction: 'pixel', preset: 'pixel-16', palette: name }) });
    assert.equal(res.status, 202, await res.clone().text());
    const { job } = (await res.json()) as { job: { id: string } };
    let state = '';
    let output = '';
    for (let i = 0; i < 600 && state !== 'succeeded' && state !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const now = (await (await app.request(`/__api/jobs/${job.id}`)).json()) as { state: string; output?: string };
      state = now.state;
      output = now.output ?? '';
    }
    assert.equal(state, 'succeeded', `the new-project job ran: ${output}`);
    const lock = parseStyleLock(readFileSync(join(root, 'projects', 'zz-pixel', 'style.lock.json'), 'utf8'), 'style.lock.json');
    assert.ok(lock.ok, lock.ok ? '' : lock.lines.join('\n'));
    if (lock.ok) {
      assert.equal(lock.value.direction, 'pixel');
      assert.equal(lock.value.pixel?.size, 16, 'the size is the preset the tab picked');
      assert.deepEqual(Object.values(lock.value.palette.tokens).sort(), COLORS.map((c) => `#${c}`).sort(), 'the colors are the uploaded palette\'s');
    }
    assert.equal(existsSync(join(root, 'projects', 'zz-pixel', 'src', 'theme.ts')), false, 'a pixel project has no theme');
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log('✨ The palette upload parses before it stores, and a job takes only what it stored.\n');
