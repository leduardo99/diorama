/**
 * The browser on demand (REND-07, D-43): installing Diorama downloads no browser, the commands that do not render never need
 * one, and the first render that does fetches Chromium once. This is the one place that knows how. The Chromium backend
 * (apps/cli/render/backends/chromium.ts) launches through `launchBrowser`, so a machine without the browser either gets it
 * with one line saying why and how big, or, where a download is not wanted (the `CI` variable is set) or fails, one line
 * naming the command that does it by hand. Never a stack trace.
 *
 * The fetch is the pinned Playwright's own `install chromium`, run with the same Node: it downloads the Chromium build that
 * Playwright version names and checks it, so the browser an export draws with is the one the lockfile pins. It fetches the
 * browser and nothing else: no project data leaves the machine.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { SheetError } from './backend.js';

/** The command that fetches the browser by hand, named in every message about it. */
export const INSTALL_COMMAND = 'npx playwright install chromium';

/**
 * What the first fetch downloads, for the line that says so: Chromium and its headless shell (which is what a render launches),
 * measured on Playwright 1.63.0's builds: 290 MB on macOS (arm64), 315 MB on Linux (x64), and about 550 MB on the disk.
 */
const DOWNLOAD_SIZE = 'about 300 MB';

/** The browser is not here and could not or may not be fetched. The message is one line, fit to print as it is. */
export class BrowserUnavailableError extends SheetError {}

export interface EnsureBrowserOptions {
  /** Where Playwright looks for Chromium (`chromium.executablePath()`). */
  executablePath: string;
  /** Whether a download is refused. Default: the `CI` environment variable is set (not empty, not `0`, not `false`). */
  ci?: boolean;
  /** Fetches the browser. Default: Playwright's `install chromium`, run with this Node. Injectable, so a test never downloads. */
  install?: () => Promise<void>;
  /** Where the one line about the download goes. Default: standard error, which a command that prints a report on stdout leaves alone. */
  log?: (line: string) => void;
}

/** Whether the `CI` variable asks for no downloads while a command runs. */
export function inCi(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.CI;
  return value !== undefined && value !== '' && value !== '0' && value.toLowerCase() !== 'false';
}

/** Playwright's own `install chromium`, run with the Node that runs Diorama. Its output is dropped: the one line before it says what is happening. */
function playwrightInstall(): Promise<void> {
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, 'install', 'chromium'], { stdio: ['ignore', 'ignore', 'ignore'], env: process.env });
    child.once('error', fail);
    child.once('exit', (code) => (code === 0 ? done() : fail(new Error(`playwright install chromium exited with ${code}`))));
  });
}

/** Fetches the browser, or refuses with one line. */
async function fetchBrowser(options: Omit<EnsureBrowserOptions, 'executablePath'>): Promise<void> {
  if (options.ci ?? inCi()) {
    throw new BrowserUnavailableError(`Diorama draws in Chromium, which is not installed here, and it is not downloaded while CI is set: run ${INSTALL_COMMAND} first.`);
  }
  (options.log ?? ((line: string) => console.error(line)))(
    `Diorama draws in Chromium, which is not installed here: downloading it once (${DOWNLOAD_SIZE}) with ${INSTALL_COMMAND}`,
  );
  try {
    await (options.install ?? playwrightInstall)();
  } catch {
    throw new BrowserUnavailableError(`Chromium could not be downloaded: run ${INSTALL_COMMAND} and read what it says.`);
  }
}

/**
 * Makes sure Chromium is there. When its executable exists nothing happens; when it does not, it is fetched (one line first),
 * or, with `ci`, refused with a `BrowserUnavailableError`.
 */
export async function ensureBrowser(options: EnsureBrowserOptions): Promise<void> {
  if (existsSync(options.executablePath)) return;
  await fetchBrowser(options);
}

/** Whether Playwright's launch failed because the browser's executable is not on the disk. */
export function isMissingExecutable(err: unknown): boolean {
  return /Executable doesn't exist/i.test(String((err as Error)?.message ?? err));
}

/**
 * Launches a browser, fetching Chromium first when it is not installed. `executablePath` says where Chromium should be; a launch
 * that still says its executable is missing (Playwright launches the headless shell, which `install chromium` fetches beside it)
 * fetches once and tries again.
 */
export async function launchBrowser<Browser>(
  launch: () => Promise<Browser>,
  executablePath: () => string,
  options: Omit<EnsureBrowserOptions, 'executablePath'> = {},
): Promise<Browser> {
  await ensureBrowser({ ...options, executablePath: executablePath() });
  try {
    return await launch();
  } catch (err) {
    if (!isMissingExecutable(err)) throw err;
    await fetchBrowser(options);
    return launch();
  }
}
