/**
 * What a render backend is called in a cache key, from facts that need no disk and no browser: the pixel backend's version
 * and the Chromium revision a Playwright manifest names. The backends (apps/cli/render/backends/) and the local server's
 * preview route (apps/server/src/preview.ts) both take their `{ id, version }` from here, so a key the server computes is the
 * key the exporter stored under, character for character (REND-01, D-29).
 *
 * Nothing here reads a file or starts a process: the manifest's text is given, and the platform and zlib version are the
 * caller's (`process`).
 */

import { jsonValueSchema, parseJson } from '@diorama/schema';

/** Where Playwright keeps the browsers it launches, from the repository root: its manifest names the Chromium revision. */
export const PLAYWRIGHT_MANIFEST = 'node_modules/playwright-core/browsers.json';

/** The platform a render was drawn on, as part of a version (`darwin-arm64`). */
export const platformOf = (process: { platform: string; arch: string }): string => `${process.platform}-${process.arch}`;

/**
 * The pixel backend's version: its schema version, and the zlib that deflated the PNG (the encoded bytes depend on it), on the
 * platform the bytes were made on.
 */
export function pixelVersion(process: { platform: string; arch: string; versions: { zlib?: string } }): string {
  return `pixel 1 (indexed PNG, zlib ${process.versions.zlib}) on ${platformOf(process)}`;
}

/** The Chromium revision a Playwright manifest (`browsers.json`) names, or null when the text does not name one. */
export function chromiumRevisionOf(manifestText: string): string | null {
  const manifest = parseJson(manifestText, jsonValueSchema, 'playwright-core/browsers.json');
  if (!manifest.ok || typeof manifest.value !== 'object' || manifest.value === null || Array.isArray(manifest.value)) return null;
  const browsers = (manifest.value as Record<string, unknown>).browsers;
  if (!Array.isArray(browsers)) return null;
  for (const entry of browsers) {
    if (typeof entry !== 'object' || entry === null || (entry as Record<string, unknown>).name !== 'chromium') continue;
    const { revision, browserVersion } = entry as Record<string, unknown>;
    return `chromium ${typeof browserVersion === 'string' ? browserVersion : 'unknown'} (revision ${String(revision)})`;
  }
  return null;
}

/** The Chromium backend's version for a manifest: the revision, on the platform (Chromium draws a little differently on each). */
export function chromiumVersion(manifestText: string, process: { platform: string; arch: string }): string | null {
  const revision = chromiumRevisionOf(manifestText);
  return revision === null ? null : `${revision} on ${platformOf(process)}`;
}

/**
 * What a backend is called in a cache key, by its id: `pixel` needs nothing but the process, `chromium` needs Playwright's
 * manifest (null when the text is not available or names no Chromium, so the caller says the key cannot be told without
 * starting a browser). The exporter's backends and the server's preview route key a sheet from this alone.
 */
export function backendVersion(
  id: 'chromium' | 'pixel',
  facts: { process: { platform: string; arch: string; versions: { zlib?: string } }; playwrightManifest: string | null },
): string | null {
  if (id === 'pixel') return pixelVersion(facts.process);
  return facts.playwrightManifest === null ? null : chromiumVersion(facts.playwrightManifest, facts.process);
}
