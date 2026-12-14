/**
 * REND-07, D-43: installing Diorama downloads no browser, the commands that do not render never need one, and the first render
 * fetches Chromium once. Three things are held here, and the CI job `Runs with no browser` runs this file with an empty browser
 * folder so they are proved where no browser exists:
 *
 *   1. `check` and `inspect` on a project whose sheets the render cache holds load neither Playwright nor Vite (a module hook
 *      in the child process logs every attempt to resolve them, which no `catch` can swallow);
 *   2. `ensureBrowser` and `launchBrowser` (apps/cli/render/browser.ts) fetch once with one line, refuse with one line when the `CI`
 *      variable is set or the fetch fails, and never name a stack;
 *   3. an export with no browser and `CI` set stops with that one line.
 *
 * The cache of the project is filled in this process with a stub session (tests/cli/stub-session.ts), so the test needs no browser.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRenderCache } from '../../apps/cli/render/cache.js';
import { INSTALL_COMMAND, BrowserUnavailableError, ensureBrowser, inCi, isMissingExecutable, launchBrowser } from '../../apps/cli/render/browser.js';
import { createKeyer } from '../../apps/cli/render/key.js';
import { createLockStamp } from '../../apps/cli/render/lock-hash.js';
import { nodeCacheStore, nodeSourceReader } from '../../apps/cli/render/node-store.js';
import { renderSheet } from '../../apps/cli/render/render-sheet.js';
import { PLAYWRIGHT_MANIFEST, backendVersion } from '../../apps/cli/render/versions.js';
import { SheetError } from '../../apps/cli/render/backend.js';
import { stubSession } from './stub-session.js';

console.log('🧪 Checking that the browser is fetched on demand ...\n');

const ROOT = resolve('.');
const FIXTURES = 'tests/fixtures/primitives';
const scratch = mkdtempSync(join(tmpdir(), 'diorama-lazy-browser-'));
const project = { name: `zz-lazy-${process.pid}`, dir: resolve('projects', `zz-lazy-${process.pid}`), rel: `projects/zz-lazy-${process.pid}` };

/** The code of a process, its output, and no stack ever (the commands print lines). */
const lines = (text: string) => text.split('\n').filter((line) => line.trim() !== '');
const stackLines = (text: string) => lines(text).filter((line) => /^\s+at\s/.test(line));

/** A copy of the fixtures project under projects/ (without its exports or cache), removed when the test ends. */
function copyFixtures(): void {
  mkdirSync(resolve('projects'), { recursive: true });
  cpSync(resolve(FIXTURES), project.dir, { recursive: true, filter: (source) => !/[\\/](assets|\.diorama)([\\/]|$)/.test(source) });
}

/** Every sheet of the copy, as the request names it (`props/cube.ts`). */
function sheetsOf(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string, prefix: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(at, entry.name), `${prefix}${entry.name}/`);
      else if (entry.name.endsWith('.ts')) out.push(`${prefix}${entry.name}`);
    }
  };
  walk(join(dir, 'sheets'), '');
  return out.sort();
}

/** A module hook for a child process: it logs, in a file, every attempt to resolve Playwright or Vite, and then lets it through. */
function writeHook(): { hook: string; log: string } {
  const log = join(scratch, 'resolved.log');
  writeFileSync(join(scratch, 'loader.mjs'), [
    "import { appendFileSync } from 'node:fs';",
    'export async function resolve(specifier, context, next) {',
    "  if (/^(playwright|playwright-core|vite)(\\/|$)/.test(specifier)) appendFileSync(process.env.DIORAMA_HOOK_LOG, `${specifier}\\n`);",
    '  return next(specifier, context);',
    '}',
    '',
  ].join('\n'));
  writeFileSync(join(scratch, 'hook.mjs'), "import { register } from 'node:module';\nregister('./loader.mjs', import.meta.url);\n");
  writeFileSync(log, '');
  return { hook: join(scratch, 'hook.mjs'), log };
}

/** Runs apps/cli/cli.ts as the commands do, with the hook, an empty browser folder and no `CI` variable. */
function cliWithHook(args: string[], hook: string, log: string, browsers: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined, NODE_OPTIONS: `--import ${new URL(`file://${hook}`).href}`, DIORAMA_HOOK_LOG: log, PLAYWRIGHT_BROWSERS_PATH: browsers };
  delete env.CI;
  const run = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('apps', 'cli', 'cli.ts'), ...args], { cwd: ROOT, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  return { code: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

try {
  // Test 2: `ensureBrowser` and `launchBrowser`, with an install that downloads nothing.
  {
    const absent = join(scratch, 'no-browser', 'chrome');
    const said: string[] = [];
    let installs = 0;
    const install = async () => { installs++; };

    await ensureBrowser({ executablePath: absent, ci: false, install, log: (line) => said.push(line) });
    assert.equal(installs, 1, 'a missing browser is fetched once');
    assert.equal(said.length, 1, 'with one line');
    assert.ok(said[0].includes(INSTALL_COMMAND) && /MB/.test(said[0]) && !said[0].includes('\n'), 'that says what it does, how big it is and the command, on one line');

    installs = 0;
    said.length = 0;
    const present = join(scratch, 'present');
    writeFileSync(present, '');
    await ensureBrowser({ executablePath: present, ci: false, install, log: (line) => said.push(line) });
    assert.deepEqual([installs, said.length], [0, 0], 'a browser that is there is neither fetched nor mentioned');

    await assert.rejects(
      ensureBrowser({ executablePath: absent, ci: true, install, log: (line) => said.push(line) }),
      (err: Error) => err instanceof BrowserUnavailableError && err instanceof SheetError && err.message.includes(INSTALL_COMMAND) && !err.message.includes('\n') && stackLines(err.message).length === 0,
      'in CI the browser is not fetched: one line names the command',
    );
    assert.deepEqual([installs, said.length], [0, 0], 'a refusal calls nothing and says nothing before it throws');

    await assert.rejects(
      ensureBrowser({ executablePath: absent, ci: false, install: async () => { throw new Error('getaddrinfo ENOTFOUND cdn.playwright.dev\n    at somewhere (file.js:1:1)'); }, log: () => {} }),
      (err: Error) => err instanceof BrowserUnavailableError && err.message.includes(INSTALL_COMMAND) && !err.message.includes('\n') && !err.message.includes('ENOTFOUND'),
      'a fetch that fails is one line with the command, not the failure behind it',
    );

    assert.equal(inCi({ CI: 'true' }), true);
    assert.equal(inCi({ CI: '1' }), true);
    assert.equal(inCi({ CI: '' }), false);
    assert.equal(inCi({ CI: '0' }), false);
    assert.equal(inCi({ CI: 'false' }), false);
    assert.equal(inCi({}), false, 'CI is not set');

    // The launch path: Playwright launches a headless shell that `install chromium` fetches beside Chromium, so a launch can say
    // its executable is missing while Chromium itself is there. One fetch, one more launch; any other failure passes through.
    const missing = new Error("browserType.launch: Executable doesn't exist at /somewhere/headless_shell");
    assert.ok(isMissingExecutable(missing) && !isMissingExecutable(new Error('Target closed')));
    installs = 0;
    said.length = 0;
    let launches = 0;
    const browser = await launchBrowser(
      async () => { if (launches++ === 0) throw missing; return 'browser'; },
      () => present,
      { ci: false, install, log: (line) => said.push(line) },
    );
    assert.deepEqual([browser, launches, installs, said.length], ['browser', 2, 1, 1], 'a launch that finds no executable fetches once and tries again');
    await assert.rejects(launchBrowser(async () => { throw new Error('Target closed'); }, () => present, { ci: false, install }), /Target closed/, 'another failure is not a missing browser');
    assert.equal(installs, 1, 'and fetches nothing');
    await assert.rejects(launchBrowser(async () => { throw missing; }, () => present, { ci: true, install }), (err: Error) => err instanceof BrowserUnavailableError, 'in CI a launch with no executable is refused');
  }

  // Test 1: check and inspect on a project whose sheets the render cache holds load no Playwright and no Vite.
  {
    copyFixtures();
    const sources = nodeSourceReader(ROOT);
    const manifest = readFileSync(resolve(ROOT, PLAYWRIGHT_MANIFEST), 'utf8');
    const version = backendVersion('chromium', { process, playwrightManifest: manifest });
    assert.ok(version, 'Playwright\'s manifest names the Chromium revision');
    const caching = {
      cache: createRenderCache(nodeCacheStore(project.dir)),
      keyer: createKeyer({ read: sources.read, list: sources.list, projectDir: project.rel, backend: { id: 'chromium', version: version! } }),
    };
    const stub = stubSession({ projectDir: project.dir, reads: {} });
    const sheets = sheetsOf(project.dir);
    assert.ok(sheets.length >= 6, `the fixtures have ${sheets.length} sheets`);
    for (const sheet of sheets) await renderSheet(stub, { project: project.name, sheet, options: { mockup: false, trim: false, noJson: false } }, caching, createLockStamp(sources.read, sources.list, project.rel));

    const browsers = join(scratch, 'empty-browsers');
    mkdirSync(browsers);
    const { hook, log } = writeHook();
    const sheet = sheets[0].replace(/\.ts$/, '');

    const inspected = cliWithHook(['inspect', project.name, sheet], hook, log, browsers);
    assert.equal(inspected.code, 0, `inspect reads the cached sheet with no browser:\n${inspected.stdout}${inspected.stderr}`);
    assert.equal(readFileSync(log, 'utf8'), '', 'inspect never resolved Playwright or Vite');

    const checked = cliWithHook(['check', project.name], hook, log, browsers);
    assert.ok(!/Executable doesn't exist|playwright install|downloading/i.test(checked.stdout + checked.stderr), `check judges the cached sheets with no browser:\n${checked.stdout}${checked.stderr}`);
    assert.equal(readFileSync(log, 'utf8'), '', 'check never resolved Playwright or Vite');
    assert.deepEqual(existsSync(browsers) ? readdirSync(browsers) : [], [], 'and nothing was fetched into the browser folder');

    // The hook does see a module that is loaded: a hook that never fires would prove nothing.
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('vite')"], {
      cwd: ROOT, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `--import ${new URL(`file://${hook}`).href}`, DIORAMA_HOOK_LOG: log },
    });
    assert.equal(probe.status, 0, probe.stderr);
    assert.match(readFileSync(log, 'utf8'), /^vite$/m, 'the hook logs a module that is resolved');
  }

  // Test 3: an export with no browser, where a download is refused, stops with one line.
  {
    const browsers = join(scratch, 'refused-browsers');
    mkdirSync(browsers);
    rmSync(join(project.dir, '.diorama'), { recursive: true, force: true });
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined, CI: '1', PLAYWRIGHT_BROWSERS_PATH: browsers };
    const run = spawnSync(process.execPath, [resolve('node_modules', 'tsx', 'dist', 'cli.mjs'), resolve('apps', 'cli', 'export.ts'), project.rel], { cwd: ROOT, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
    assert.notEqual(run.status, 0, `an export with no browser and CI set fails:\n${run.stdout}${run.stderr}`);
    const said = lines(run.stderr).filter((line) => line.includes(INSTALL_COMMAND));
    assert.equal(said.length, 1, `it says how to fetch the browser once, in one line:\n${run.stderr}`);
    assert.equal(stackLines(run.stdout + run.stderr).length, 0, 'and prints no stack');
    assert.deepEqual(readdirSync(browsers), [], 'and fetches nothing');
  }
} finally {
  rmSync(project.dir, { recursive: true, force: true });
  rmSync(scratch, { recursive: true, force: true });
}

console.log('✅ Lazy browser checks passed: check and inspect load none, and a render without one says how to get it');
