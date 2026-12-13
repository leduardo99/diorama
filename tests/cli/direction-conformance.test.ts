/**
 * The registry of art directions (ARCH-04, D-44): a project's style lock picks its direction, the direction picks the backend, and
 * nothing outside the registry asks "is this pixel art?". The suite reads the registry itself, so a direction added later is held to
 * the same rules with no change here.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { judgeImageFile, readLockFile, runChecks } from '../../apps/cli/checks.js';
import { backendFor, directionOf, directionOfLock, directions } from '../../apps/cli/directions.js';
import { findProject } from '../../apps/cli/project.js';
import { loadRules } from '../../apps/cli/rules.js';

console.log('🧪 Checking the art direction registry ...\n');

// Test 4: the lock's direction is the project's; no lock is volume; a direction outside the registry lists the ones inside it.
{
  assert.equal(directionOf({ dir: 'tests/fixtures/pixel' }).id, 'pixel', 'the pixel fixture is a pixel project');
  assert.equal(directionOf({ dir: 'tests/fixtures/pixel' }).backend, 'pixel', 'drawn by the pixel backend');
  assert.equal(directionOf({ dir: 'tests/fixtures/primitives' }).id, 'volume', 'the primitives fixture is a volume project');
  assert.equal(directionOf({ dir: 'tests/fixtures/primitives' }).backend, 'chromium', 'drawn in Chromium');
  assert.equal(directionOf({ dir: 'tests/fixtures/does-not-exist' }).id, 'volume', 'a folder with no lock is volume, as every project was before the lock');
  assert.equal(directionOfLock('{ not json').id, 'volume', 'a lock that is not JSON is left to `check`, and draws as it did');
  assert.equal(directionOfLock('{"direction":"painted"}').id, 'painted');
  assert.throws(() => directionOfLock('{"direction":"isometric"}'), (err: Error) => /pixel/.test(err.message) && /painted/.test(err.message) && /volume/.test(err.message) && /isometric/.test(err.message), 'an unknown direction fails with the list of known ones');
  assert.throws(() => directionOfLock('{"direction":"toString"}'), /not one of the known art directions/, 'a name inherited from Object is not a direction');
}

// Every registered direction names itself, its backend, and a backend the registry can make; the pixel one starts no browser.
{
  for (const [id, direction] of Object.entries(directions)) {
    assert.equal(direction.id, id, `${id} is registered under its own id`);
    assert.ok(['pixel', 'chromium'].includes(direction.backend), `${id} names a backend`);
    const backend = backendFor(direction, { rootDir: process.cwd() });
    assert.equal(backend.id, direction.backend, `${id} draws with the backend it names`);
    assert.equal(typeof backend.version, 'function');
    await backend.close();
  }
  assert.deepEqual([...directions.pixel.presets].sort(), ['pixel-16', 'pixel-32', 'pixel-48'], 'the pixel direction offers the three size presets');
  assert.equal(directions.pixel.trim, false, 'pixel sheets are not trimmed');
  assert.equal(directions.volume.trim, true);
}

// No code outside the registry tests a lock's direction for 'pixel' (the options of `new-project`, a flag of the command line, are not a lock).
// The lock schema is the one other place: "a pixel lock has its pixel block" is a rule of the lock's own format, not a choice of backend.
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
  assert.deepEqual(found, [], `these files test for the pixel direction outside apps/cli/directions.ts:\n${found.join('\n')}`);
}

/** What a `<name>-bad-expected.json` lists: the findings of the project's sheets, and of the images made outside Diorama to hold against another project's lock. */
interface ExpectedBad {
  findings: { rule: string; sheet: string; cell: number }[];
  images?: { image: string; atlas?: string; against: string; findings: { rule: string; sheet: string; cell: number }[] }[];
}

// The checks of every direction (CHK-01, CHK-02, D-25): every good fixture of a direction has no open A1 finding, and each `<name>-bad` fixture
// produces exactly the findings its `<name>-bad-expected.json` lists, no more and no fewer. Every exact rule of a direction has a bad case
// that raises it and a good fixture that does not. The suite reads the registry and the fixtures folder, so a direction or a fixture added
// later is held to the same rules with no change here.
{
  const ROOT = resolve('.');
  const fixtures = readdirSync('tests/fixtures', { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const rules = loadRules(ROOT).map((loaded) => loaded.rule);
  let judged = 0;
  for (const direction of Object.values(directions)) {
    if (direction.checks.length === 0) continue;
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

      // Images made outside Diorama (scripts/make-bad-images.ts): the rules the engine cannot break. Each is judged against a project's lock,
      // by the function `check --image` runs and by the command itself, and must raise exactly the findings listed, no more and no fewer.
      for (const entry of expected.images ?? []) {
        const against = findProject(entry.against, ROOT)!;
        assert.equal(directionOf(against).id, direction.id, `${entry.image} is held to the lock of a ${direction.id} project`);
        const judgedImage = judgeImageFile(direction, entry.image, entry.atlas, readLockFile(against.dir));
        assert.deepEqual(judgedImage.findings.map(line).sort(), entry.findings.map(line).sort(), `${entry.image} produces exactly the findings of ${name}-expected.json`);
        for (const finding of judgedImage.findings) raised.add(finding.rule);
        const cli = spawnSync(process.execPath, ['--import', 'tsx', 'apps/cli/cli.ts', 'check', entry.against, '--image', entry.image, ...(entry.atlas ? ['--atlas', entry.atlas] : [])], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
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
  assert.ok(judged > 0, 'at least one direction has checks, and the suite judged its fixtures');
  // A direction with no checks draws nothing here: `check` on it starts no renderer.
  assert.deepEqual(await runChecks(findProject('tests/fixtures/primitives', ROOT)!, ROOT), { findings: [], deviations: [], errors: [] }, 'a volume project is not judged, and so is not rendered');
}

console.log('✅ art direction registry checks passed\n');
