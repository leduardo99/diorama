/**
 * The registry of art directions (ARCH-04, D-44): a project's style lock picks its direction, the direction picks the backend, and
 * nothing outside the registry asks "is this pixel art?". The suite reads the registry itself, so a direction added later is held to
 * the same rules with no change here. Diorama has one direction, `volume`; the two it removed are refused with a message.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { judgeImageFile, matchOverrides, readLockFile, runChecks, runLockChecks } from '../../apps/cli/checks.js';
import { backendFor, directionOf, directionOfLock, directions } from '../../apps/cli/directions.js';
import { findProject } from '../../apps/cli/project.js';
import { loadRules } from '../../apps/cli/rules.js';
import { transparentPng } from './helpers.js';

console.log('🧪 Checking the art direction registry ...\n');

// Test 4: the lock's direction is the project's; no lock is volume; a direction outside the registry lists the ones inside it.
{
  assert.equal(directionOf({ dir: 'tests/fixtures/primitives' }).id, 'volume', 'the primitives fixture is a volume project');
  assert.equal(directionOf({ dir: 'tests/fixtures/primitives' }).backend, 'chromium', 'drawn in Chromium');
  assert.equal(directionOf({ dir: 'tests/fixtures/does-not-exist' }).id, 'volume', 'a folder with no lock is volume, as every project was before the lock');
  assert.equal(directionOfLock('{ not json').id, 'volume', 'a lock that is not JSON is left to `check`, and draws as it did');
  assert.deepEqual(Object.keys(directions), ['volume'], 'the registry holds one direction');
  assert.equal(directionOfLock('{"direction":"volume"}').id, 'volume');
  assert.throws(() => directionOfLock('{"direction":"isometric"}'), (err: Error) => /volume/.test(err.message) && /isometric/.test(err.message), 'an unknown direction fails with the list of known ones');
  // A direction Diorama removed is refused with a message that says so and says what to write, never drawn as volume (T-02-97).
  for (const removed of ['pixel', 'painted']) {
    assert.throws(
      () => directionOfLock(`{"direction":"${removed}"}`),
      (err: Error) => err.message.includes(JSON.stringify(removed)) && /removed from Diorama on 2026-12-14/.test(err.message) && /2\.5D/.test(err.message) && /"volume"/.test(err.message),
      `a lock that names ${removed} is refused with the removed message`,
    );
  }
  assert.throws(() => directionOfLock('{"direction":"toString"}'), /not one of the known art directions/, 'a name inherited from Object is not a direction');
}

// Every registered direction names itself, its backend, and a backend the registry can make.
{
  for (const [id, direction] of Object.entries(directions)) {
    assert.equal(direction.id, id, `${id} is registered under its own id`);
    assert.ok(direction.backend === 'chromium', `${id} names a backend`);
    const backend = backendFor(direction, { rootDir: process.cwd() });
    assert.equal(backend.id, direction.backend, `${id} draws with the backend it names`);
    assert.equal(typeof backend.version, 'function');
    await backend.close();
  }
  assert.deepEqual(Object.keys(directions.volume).sort(), ['backend', 'checks', 'id', 'ruleTags'], 'a direction is its id, its backend, its checks and its rule tags: nothing else');
}

// No code outside the registry tests a lock's direction for a removed one (the options of `new-project`, a flag of the command line, are not a lock).
// The lock schema is the one other place: it names the directions a lock may say, which is not a choice of backend.
{
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  for (const root of ['apps', 'packages', 'scripts']) walk(root);
  const found = files
    .filter((file) => !file.endsWith(join('apps', 'cli', 'directions.ts')) && !file.endsWith(join('packages', 'schema', 'src', 'style-lock.ts')))
    .filter((file) => /\.direction\s*[!=]==?\s*['"]pixel['"]|\.backend\s*[!=]==?\s*['"]pixel['"]/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(found, [], `these files test for a removed direction outside apps/cli/directions.ts:\n${found.join('\n')}`);
}

/** What a `<name>-bad-expected.json` lists: the findings of the project's sheets, and of the images made outside Diorama to hold against another project's lock. */
interface ExpectedBad {
  findings: { rule: string; sheet: string; cell: number }[];
  locks?: { lock: string; findings: { rule: string; sheet: string; cell: number }[] }[];
  images?: { image: string; atlas?: string; normal?: string; against: string; findings: { rule: string; sheet: string; cell: number }[] }[];
  clean?: { image: string; atlas?: string; normal?: string; against: string }[];
}

// The checks of every direction (CHK-01, CHK-02, D-25): every good fixture of a direction has no open A1 finding, and each `<name>-bad` fixture
// produces exactly the findings its `<name>-bad-expected.json` lists, no more and no fewer. Every exact rule of a direction has a bad case
// that raises it and a good fixture that does not. The suite reads the registry and the fixtures folder, so a direction or a fixture added
// later is held to the same rules with no change here.
{
  const ROOT = resolve('.');
  const fixtures = readdirSync('tests/fixtures', { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const rules = loadRules(ROOT).map((loaded) => loaded.rule);
  let withChecks = 0;
  let judged = 0;
  for (const direction of Object.values(directions)) {
    if (direction.checks.length === 0) continue;
    withChecks++;
    const mine = fixtures.filter((name) => directionOf({ dir: join('tests/fixtures', name) }).id === direction.id);
    const bad = mine.filter((name) => name.endsWith('-bad'));
    const good = mine.filter((name) => !name.endsWith('-bad'));
    assert.ok(good.length > 0, `${direction.id} has checks and no good fixture to hold them to`);
    assert.ok(bad.length > 0, `${direction.id} has checks and no bad fixture (tests/fixtures/<name>-bad) that raises them`);

    for (const name of good) {
      const ref = findProject(`tests/fixtures/${name}`, ROOT)!;
      const found = await runChecks(ref, ROOT);
      assert.deepEqual(found.errors, [], `every sheet of ${name} draws`);
      assert.deepEqual(found.findings.filter((finding) => finding.tier === 'A1').map((finding) => `${finding.rule} ${finding.sheet} cell ${finding.cell}`), [], `${name} is a good fixture: no open A1 finding`);
      // The heuristic (A2) checks hold the good fixtures too: a good fixture draws no warning, so LT-02 and every A2 rule after it is held to art that is right (D-06).
      assert.deepEqual(found.findings.filter((finding) => finding.tier === 'A2').map((finding) => `${finding.rule} ${finding.sheet} cell ${finding.cell}`), [], `${name} is a good fixture: no A2 warning`);
      judged++;
    }

    const raised = new Set<string>();
    for (const name of bad) {
      const expected = JSON.parse(readFileSync(`tests/fixtures/${name}-expected.json`, 'utf8')) as ExpectedBad;
      const ref = findProject(`tests/fixtures/${name}`, ROOT)!;
      const found = await runChecks(ref, ROOT);
      assert.deepEqual(found.errors, [], `every sheet of ${name} draws`);
      const line = (finding: { rule: string; sheet: string; cell: number }) => `${finding.rule} ${finding.sheet} cell ${finding.cell}`;
      assert.deepEqual(found.findings.map(line).sort(), expected.findings.map(line).sort(), `${name} produces exactly the findings of ${name}-expected.json`);
      for (const finding of found.findings) raised.add(finding.rule);
      judged++;

      // Locks that break a rule of the lock itself (CL-02, CL-04): each is judged alone, because a bad lock inside the project would add its findings to every
      // sheet of it, and must raise exactly its findings. The lock checks run once on the lock, so the good fixtures above have none.
      for (const entry of expected.locks ?? []) {
        const lock: unknown = JSON.parse(readFileSync(entry.lock, 'utf8'));
        const split = matchOverrides(runLockChecks(lock), lock);
        assert.deepEqual(split.open.map(line).sort(), entry.findings.map(line).sort(), `${entry.lock} produces exactly the findings of ${name}-expected.json`);
        for (const finding of split.open) raised.add(finding.rule);
        judged++;
      }

      // The controls (scripts/make-bad-images.ts): the same pictures with nothing wrong are clean, through the function and through the command, so a
      // bad image is bad for its one defect. They are the good case of every rule that only an outside image can break.
      for (const entry of expected.clean ?? []) {
        const against = findProject(entry.against, ROOT)!;
        assert.deepEqual(judgeImageFile(direction, entry.image, entry.atlas, readLockFile(against.dir), entry.normal).findings, [], `${entry.image} is clean`);
        const cli = spawnSync(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'check', entry.against, '--image', entry.image, ...(entry.atlas ? ['--atlas', entry.atlas] : []), ...(entry.normal ? ['--normal', entry.normal] : [])], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
        assert.equal(cli.status, 0, `check --image exits 0 on ${entry.image}:\n${cli.stdout}${cli.stderr}`);
        judged++;
      }

      // Images made outside Diorama (scripts/make-bad-images.ts): the rules the engine cannot break. Each is judged against a project's lock,
      // by the function `check --image` runs and by the command itself, and must raise exactly the findings listed, no more and no fewer.
      for (const entry of expected.images ?? []) {
        const against = findProject(entry.against, ROOT)!;
        assert.equal(directionOf(against).id, direction.id, `${entry.image} is held to the lock of a ${direction.id} project`);
        const judgedImage = judgeImageFile(direction, entry.image, entry.atlas, readLockFile(against.dir), entry.normal);
        assert.deepEqual(judgedImage.findings.map(line).sort(), entry.findings.map(line).sort(), `${entry.image} produces exactly the findings of ${name}-expected.json`);
        for (const finding of judgedImage.findings) raised.add(finding.rule);
        const cli = spawnSync(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'check', entry.against, '--image', entry.image, ...(entry.atlas ? ['--atlas', entry.atlas] : []), ...(entry.normal ? ['--normal', entry.normal] : [])], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
        const output = `${cli.stdout}${cli.stderr}`.replace(/\u001b\[[0-9;]*m/g, '');
        assert.equal(cli.status, 1, `check --image exits 1 on ${entry.image}:\n${output}`);
        for (const finding of entry.findings) assert.ok(output.includes(`${finding.rule} A1 ${finding.sheet} cell ${finding.cell}`), `check --image names ${finding.rule} on ${finding.sheet}:\n${output}`);
        judged++;
      }
    }

    // The same image with nothing wrong must pass: a good case for the rules the bad images break is the good fixtures, judged above.
    const exact = rules.filter((rule) => rule.tier === 'A1' && rule.direction.includes(direction.id));
    for (const rule of exact) assert.ok(raised.has(rule.id), `${rule.id} is an exact rule of ${direction.id} and no bad fixture raises it`);
  }
  // Vacuous while no direction has checks, kept for the next one: a direction with checks has fixtures, and the suite judged them.
  assert.ok(judged >= withChecks, 'every direction with checks had its fixtures judged');

  // `check --image` refuses what it cannot judge with a message, never a stack (T-02-29). What the function refuses (a missing file, a file that is not
  // a PNG, a picture that declares more pixels than it may, an atlas that does not fit) is tested in tests/cli/check-runner.test.ts with a direction of its
  // own; here the command: an option that needs the other, a direction with no checks to run, and `--json`.
  {
    const scratch = mkdtempSync(join(tmpdir(), 'diorama-02-11-'));
    const removedName = `zz-removed-direction-${process.pid}`;
    const removedProject = join('projects', removedName);
    try {
      writeFileSync(join(scratch, 'plain.png'), transparentPng(4, 4));
      const cli = (...args: string[]) => {
        const done = spawnSync(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'check', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
        return { status: done.status, text: `${done.stdout}${done.stderr}`.replace(/\u001b\[[0-9;]*m/g, '') };
      };
      const noAtlas = cli('tests/fixtures/primitives', '--atlas', 'x.json');
      assert.equal(noAtlas.status, 1);
      assert.match(noAtlas.text, /--atlas goes with --image/, '--atlas alone says it needs --image');
      const volume = cli('tests/fixtures/primitives', '--image', join(scratch, 'plain.png'));
      assert.equal(volume.status, 0, `a plain picture has no finding against a volume lock:\n${volume.text}`);
      assert.match(volume.text, /no open finding against the style lock/, 'and check --image says so');
      // A lock that names a removed direction is a message with no stack, in `check` as in `check --image`. The project is a folder of
      // `projects/` (the commands look nowhere else), removed when the test ends.
      mkdirSync('projects', { recursive: true });
      mkdirSync(removedProject, { recursive: true });
      writeFileSync(join(removedProject, 'style.lock.json'), JSON.stringify({ version: 1, direction: 'pixel' }));
      for (const args of [[removedName], [removedName, '--image', join(scratch, 'plain.png')]]) {
        const refused = cli(...args);
        assert.equal(refused.status, 1, `check ${args.join(' ')} refuses the removed direction`);
        assert.match(refused.text, /removed from Diorama on 2026-12-14/);
        assert.doesNotMatch(refused.text, /at .*\.ts:\d+/, 'a refusal is a message, never a stack trace');
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
      rmSync(removedProject, { recursive: true, force: true });
    }
  }
  // Volume has heuristic checks, so a volume project is rendered and judged: the good fixture has nothing open, and the bad one is judged exactly above.
  assert.deepEqual(await runChecks(findProject('tests/fixtures/primitives', ROOT)!, ROOT), { findings: [], deviations: [], errors: [] }, 'a good volume project is judged and has no finding');
  // A direction's registry entry lists the heuristic checks of `@diorama/core/heuristics` and the exact checks of `@diorama/volume/checks`, the way every later check is added.
  assert.deepEqual(directions.volume.checks.map((check) => check.id), ['pillow-shading', 'emissive-in-ramp', 'normal-map-valid'], 'the volume entry lists the heuristic and the map checks');
}

console.log('✅ art direction registry checks passed\n');
