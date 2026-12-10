import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../apps/server/src/app';
import { SERVER_POLICY, WorkspaceError, assetId, createWorkspace, pathSegments, projectName, trashId, type WorkspaceCode } from '../../apps/server/src/workspace';

console.log('🧪 Checking the workspace sandbox ...\n');

// A repository in miniature, and a folder beside it that is outside: the symlinks point there.
const sandbox = mkdtempSync(join(tmpdir(), 'diorama-workspace-'));
const root = join(sandbox, 'repo');
const outside = join(sandbox, 'outside');
const put = (path: string, text = 'x') => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
put(join(root, 'projects/foo/sheets/a.ts'));
put(join(root, 'projects/foo/assets/a.png'));
put(join(root, 'projects/foo-bar/assets/x.png'));
put(join(root, 'apps/cli/secret.ts'));
put(join(outside, 'secret.png'), 'secret');
symlinkSync(outside, join(root, 'projects/foo/assets/out'));
symlinkSync(join(root, 'apps/cli'), join(root, 'projects/foo/review'));
symlinkSync(join(outside, 'created-by-a-write'), join(root, 'projects/foo/assets/dangling'));
symlinkSync(outside, join(root, 'projects/linked'));

const refused = (run: () => unknown, code: WorkspaceCode | WorkspaceCode[], label: string) => {
  const codes = Array.isArray(code) ? code : [code];
  try {
    run();
  } catch (err) {
    assert.ok(err instanceof WorkspaceError, `${label}: a WorkspaceError, got ${String(err)}`);
    assert.ok(codes.includes(err.code), `${label}: ${err.code} is not one of ${codes.join(', ')}`);
    return;
  }
  assert.fail(`${label}: was not refused`);
};
const refusedAsync = async (run: () => Promise<unknown>, code: WorkspaceCode | WorkspaceCode[], label: string) => {
  const codes = Array.isArray(code) ? code : [code];
  try {
    await run();
  } catch (err) {
    assert.ok(err instanceof WorkspaceError, `${label}: a WorkspaceError, got ${String(err)}`);
    assert.ok(codes.includes(err.code), `${label}: ${err.code} is not one of ${codes.join(', ')}`);
    return;
  }
  assert.fail(`${label}: was not refused`);
};

try {
  const ws = createWorkspace(root, SERVER_POLICY);

  // Test 1: a path is plain names under the root; everything else is refused before the disk is touched.
  assert.equal(ws.resolve('projects/foo/sheets/a.ts', 'read'), join(root, 'projects/foo/sheets/a.ts'));
  for (const bad of ['../x', '/etc/passwd', 'projects/foo/../../x', 'a\0b']) refused(() => ws.resolve(bad, 'read'), ['workspace.outside', 'workspace.bad-path'], `path ${JSON.stringify(bad)}`);
  for (const bad of ['', '.', 'a//b', 'a/./b', 'a\\b', 'C:/x', 'projects/foo/', undefined, null, 5]) {
    refused(() => ws.resolve(bad as string, 'read'), ['workspace.outside', 'workspace.bad-path'], `path ${JSON.stringify(bad)}`);
  }
  // An encoded traversal is only text here: the percent signs are names, and no file has them.
  assert.equal(ws.resolve('projects/foo/%2e%2e/x', 'read'), join(root, 'projects/foo/%2e%2e/x'));
  assert.deepEqual(pathSegments('projects/foo/a.ts'), ['projects', 'foo', 'a.ts']);

  // Test 2: a link that leads out is refused, to read or to write, however deep the path goes under it.
  refused(() => ws.resolve('projects/foo/assets/out/x.png', 'read'), 'workspace.outside', 'link out, a file that does not exist');
  refused(() => ws.resolve('projects/foo/assets/out/secret.png', 'read'), 'workspace.outside', 'link out, a file that exists');
  refused(() => ws.resolve('projects/foo/assets/out', 'read'), 'workspace.outside', 'link out, the link itself');
  refused(() => ws.resolve('projects/foo/assets/out/new.png', 'write'), 'workspace.outside', 'link out, a write');
  refused(() => ws.resolve('projects/foo/assets/dangling', 'write'), 'workspace.outside', 'a link that points nowhere is where a write would create its target');
  refused(() => ws.resolve('projects/linked/a.png', 'read'), 'workspace.outside', 'a project folder that is a link out');
  await refusedAsync(() => ws.readFile('projects/foo/assets/out/secret.png'), 'workspace.outside', 'reading through a link');
  await refusedAsync(() => ws.writeFile('projects/foo/assets/out/new.png', 'x'), 'workspace.outside', 'writing through a link');
  assert.equal(existsSync(join(outside, 'new.png')), false, 'nothing was written outside');
  await refusedAsync(() => ws.rm('projects/foo/assets/out/secret.png'), 'workspace.outside', 'deleting through a link');
  assert.ok(existsSync(join(outside, 'secret.png')), 'the file outside is still there');
  // A link that stays inside the repository but leads out of the write allowlist does not make a way in either.
  refused(() => ws.resolve('projects/foo/review/secret.ts', 'write'), 'workspace.not-allowed', 'a link to apps/ is no way to write there');
  assert.equal(ws.resolve('projects/foo/review/secret.ts', 'read'), join(root, 'projects/foo/review/secret.ts'), 'but it can be read: the repository is readable');
  assert.equal(ws.contains('projects/foo/assets/out/secret.png'), false);
  assert.equal(ws.contains('projects/foo/assets/a.png'), true);

  // Test 3: the allowlist is judged by segment; the order of its entries changes no verdict.
  const policy = { read: ['.'], write: ['projects/foo'] };
  for (const write of [policy.write, ['x', ...policy.write], [...policy.write, 'x']]) {
    const narrow = createWorkspace(root, { read: policy.read, write });
    refused(() => narrow.resolve('projects/foo-bar/assets/x.png', 'write'), 'workspace.not-allowed', 'a sibling that shares a prefix');
    refused(() => narrow.resolve('projects/foobar', 'write'), 'workspace.not-allowed', 'a name that starts with the entry');
    refused(() => narrow.resolve('projects', 'write'), 'workspace.not-allowed', 'the folder above the entry');
    assert.equal(narrow.resolve('projects/foo/assets/x.png', 'write'), join(root, 'projects/foo/assets/x.png'));
    assert.equal(narrow.resolve('projects/foo', 'write'), join(root, 'projects/foo'), 'the entry itself');
  }
  // The server's policy: every project folder and what is in it, the trash and the state folder; not projects/ itself, not the code.
  assert.ok(ws.resolve('projects/foo-bar/assets/x.png', 'write'));
  assert.ok(ws.resolve('.diorama-trash/assets/foo/x', 'write') && ws.resolve('.diorama/jobs/x/outfit.json', 'write'));
  for (const bad of ['projects', 'apps/cli/secret.ts', 'package.json', '.diorama-trash-not', '.dioramas/x', '.git/config']) refused(() => ws.resolve(bad, 'write'), 'workspace.not-allowed', `write ${bad}`);
  assert.ok(ws.resolve('apps/cli/secret.ts', 'read'), 'the repository may be read');

  // Test 4: ids are names; one that names nothing is refused with a code, never turned into a path.
  for (const bad of ['', '.', '..', undefined, null, 5, 'Foo Bar', 'a/b', '../x', '.hidden', 'a..b', '-rf']) {
    assert.throws(() => projectName(bad), (err) => err instanceof WorkspaceError && err.code === 'workspace.bad-id', `projectName ${JSON.stringify(bad)}`);
    await refusedAsync(() => ws.projectId(bad), 'workspace.bad-id', `projectId ${JSON.stringify(bad)}`);
  }
  await refusedAsync(() => ws.projectId('ghost'), 'workspace.bad-id', 'a name with no folder in projects/');
  await refusedAsync(() => ws.projectId('linked'), 'workspace.bad-id', 'a link is no project folder');
  assert.equal(await ws.projectId('foo'), 'foo');
  assert.deepEqual(await ws.projects(), ['foo', 'foo-bar'], 'the links are not projects');
  for (const bad of ['', '..', '../../x', 'a/b', undefined]) assert.throws(() => trashId(bad), (err) => err instanceof WorkspaceError && err.code === 'workspace.bad-id', `trashId ${JSON.stringify(bad)}`);
  assert.equal(trashId('2026-12-10T15-20-00-000Z-1'), '2026-12-10T15-20-00-000Z-1', 'the ids a delete writes keep their T and Z');
  assert.deepEqual(assetId('chars/wolf/walk.png'), { path: 'chars/wolf/walk.png', base: 'chars/wolf/walk', ext: '.png' });
  assert.deepEqual(assetId('a/idle.1.webp'), { path: 'a/idle.1.webp', base: 'a/idle.1', ext: '.webp' });
  for (const bad of ['', '../x.png', 'a//b.png', '/a.png', 'a/b.ts', 'a/b', 'a/.hidden.png', 'a\0.png', undefined]) {
    assert.throws(() => assetId(bad), (err) => err instanceof WorkspaceError && ['workspace.bad-id', 'workspace.bad-path', 'workspace.outside'].includes(err.code), `assetId ${JSON.stringify(bad)}`);
  }

  // The operations: they work inside, move through the policy, and leave no temporary file behind.
  await ws.writeFile('projects/foo/assets/new/b.json', '{}').then(
    () => assert.fail('the folder is made first'),
    () => {},
  );
  await ws.mkdir('projects/foo/assets/new');
  await ws.writeFile('projects/foo/assets/new/b.json', '{"a":1}');
  assert.equal(await ws.readFile('projects/foo/assets/new/b.json'), '{"a":1}');
  assert.deepEqual(readdirSync(join(root, 'projects/foo/assets/new')), ['b.json'], 'no temporary file is left');
  assert.deepEqual(await ws.walk('projects/foo/assets'), ['a.png', 'new/b.json'], 'walk lists files, not links');
  assert.deepEqual(await ws.walk('projects/ghost'), []);
  await ws.mkdir('.diorama-trash');
  await ws.rename('projects/foo/assets/new', '.diorama-trash/x');
  assert.equal(await ws.exists('.diorama-trash/x/b.json'), true);
  await refusedAsync(() => ws.rename('projects/foo/assets/a.png', 'apps/cli/a.png'), 'workspace.not-allowed', 'a move out of the allowlist');
  await refusedAsync(() => ws.rename('apps/cli/secret.ts', '.diorama-trash/s.ts'), 'workspace.not-allowed', 'a move from outside the allowlist');
  assert.ok(existsSync(join(root, 'apps/cli/secret.ts')), 'and nothing moved');
  await ws.rm('.diorama-trash/x');
  assert.equal(await ws.exists('.diorama-trash/x'), false);
  await refusedAsync(() => ws.rm('apps'), 'workspace.not-allowed', 'deleting code');

  // Test 5: a route turns what it is given into ids first, so a traversal is a 400 and the disk is not asked.
  const app = createApp({ root });
  for (const [project, subpath] of [
    ['foo', '../../etc/passwd'],
    ['foo', '..%2F..%2Fetc%2Fpasswd'],
    ['foo', '/etc/passwd.png'],
    ['foo', ''],
    ['', 'a.png'],
    ['..', 'a.png'],
    ['foo/../foo', 'a.png'],
  ]) {
    const res = await app.request(`/__api/asset-files?${new URLSearchParams({ project, subpath })}`);
    const body = (await res.json()) as { code?: string; error?: string };
    assert.equal(res.status, 400, `${project} ${subpath}: ${JSON.stringify(body)}`);
    assert.match(String(body.code), /^workspace\.(bad-id|bad-path)$/, `${project} ${subpath}`);
  }
  const linked = await app.request(`/__api/asset-files?${new URLSearchParams({ project: 'foo', subpath: 'out/secret.png' })}`);
  assert.equal(linked.status, 403, 'a plain name through a link that leads out is refused as outside');
  assert.equal(((await linked.json()) as { code?: string }).code, 'workspace.outside');
  const ok = await app.request(`/__api/asset-files?${new URLSearchParams({ project: 'foo', subpath: 'a.png' })}`);
  assert.equal(ok.status, 200);
  assert.deepEqual(((await ok.json()) as { files: Array<{ kind: string }> }).files.map((f) => f.kind), ['image', 'sheet'], 'the image and its sheet, which has no atlas');

  // The catalog lists what the workspace lets it read: a project whose assets/ is a link out is left out, nothing of outside is listed.
  mkdirSync(join(root, 'projects/bar'));
  symlinkSync(outside, join(root, 'projects/bar/assets'));
  const listed = await app.request('/__api/assets');
  assert.equal(listed.status, 200);
  const assets = (await listed.json()) as Array<{ project: string; subpath: string }>;
  assert.ok(assets.some((a) => a.project === 'foo' && a.subpath === 'a.png'), 'the project that is whole is listed');
  assert.ok(!assets.some((a) => a.project === 'bar' || a.subpath.includes('secret')), 'what a link leads to is not listed');

  console.log('✅ workspace checks passed');
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
