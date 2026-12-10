/**
 * What stands between any web page in the user's browser and the local API (D-20, D-21). Every request is checked in
 * this order, and the first failure answers:
 *
 *   1. Host: exactly `127.0.0.1:<port>` or `localhost:<port>`, the server's own port. A page on another site that
 *      rebinds its name to 127.0.0.1 (DNS rebinding) still sends its own name as Host, and is refused (403).
 *   2. Origin, when the request has one: `http://` plus an allowed Host. A cross-site request, whether it reads or writes,
 *      names the site it comes from (403).
 *   3. The token, for everything under `/__api`: the `Authorization: Bearer` header or the `diorama_api_<port>` cookie,
 *      compared in constant time. Never the URL: the query string is not looked at (401).
 *
 * Pages and Vite's own files need the first two alone; the viewer receives the token in a cookie when it loads a page
 * (`nodeGuard` with `setCookie`). The answers say nothing of which check failed beyond the status.
 *
 * This file imports nothing of the server's other files (the dev server loads this one with its config, before the app
 * is loadable) and no package but a type of `hono`.
 */

import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { MiddlewareHandler } from 'hono';
import { cookieName } from './token';

/** The Host values of a server on `port`: its two loopback names, nothing else. */
export const allowedHosts = (port: number): string[] => [`127.0.0.1:${port}`, `localhost:${port}`];

/** What a guard needs to know about the server it guards: its actual port and its token. */
export interface GuardContext {
  port: number;
  token: string;
}

/** A context, or a way to get it once the server is listening (a dev server learns its port when it starts). */
export type GuardSource = GuardContext | (() => GuardContext | null | undefined);

/** The parts of a request the decision reads. `path` is the request path as received, with or without a query string. */
export interface GuardInput {
  host?: string;
  origin?: string;
  authorization?: string;
  cookie?: string;
  path: string;
}

export type GuardResult = { ok: true } | { ok: false; status: 403 | 401; code: 'host' | 'origin' | 'token' };

/** The path as the router reads it: without its query or fragment, percent-escapes decoded as Hono decodes them. */
function routedPath(path: string): string {
  const bare = path.split(/[?#]/, 1)[0];
  if (!bare.includes('%')) return bare;
  try {
    return decodeURI(bare);
  } catch {
    return bare.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      try {
        return decodeURI(run);
      } catch {
        return run;
      }
    });
  }
}

/** Whether a path is the API's: `/__api` itself or anything under it, by its raw or its decoded spelling. */
const isApi = (path: string): boolean => [path.split(/[?#]/, 1)[0], routedPath(path)].some((p) => p === '/__api' || p.startsWith('/__api/'));

const sameToken = (given: string, token: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** The values the cookie header carries under a name. */
function cookieValues(header: string | undefined, name: string): string[] {
  const out: string[] = [];
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) out.push(part.slice(at + 1).trim());
  }
  return out;
}

/** Decides one request against one server (see the order above). */
export function checkRequest(input: GuardInput, context: GuardContext): GuardResult {
  const hosts = allowedHosts(context.port);
  const host = input.host?.toLowerCase();
  if (!host || !hosts.includes(host)) return { ok: false, status: 403, code: 'host' };
  if (input.origin !== undefined && !hosts.some((allowed) => `http://${allowed}` === input.origin!.toLowerCase())) {
    return { ok: false, status: 403, code: 'origin' };
  }
  if (isApi(input.path)) {
    const bearer = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(input.authorization ?? '')?.[1];
    const given = [...(bearer ? [bearer] : []), ...cookieValues(input.cookie, cookieName(context.port))];
    if (!given.some((candidate) => sameToken(candidate, context.token))) return { ok: false, status: 401, code: 'token' };
  }
  return { ok: true };
}

const resolveSource = (source: GuardSource): GuardContext | null => (typeof source === 'function' ? (source() ?? null) : source);

/** What a refusal says: the status and one word. Nothing about which header failed. */
const refusal = (result: Extract<GuardResult, { ok: false }>) => ({ status: result.status, body: JSON.stringify({ error: result.status === 403 ? 'forbidden' : 'unauthorized' }) });

/**
 * The guard as a Hono middleware (`createApp({ guard })` runs it before every route). With no context yet it refuses
 * everything: a guard that does not know its port cannot tell a right Host from a wrong one.
 */
export function guard(source: GuardSource): MiddlewareHandler {
  return async (c, next) => {
    const context = resolveSource(source);
    const result: GuardResult = context
      ? checkRequest({ host: c.req.header('host'), origin: c.req.header('origin'), authorization: c.req.header('authorization'), cookie: c.req.header('cookie'), path: c.req.path }, context)
      : { ok: false, status: 403, code: 'host' };
    if (result.ok) return next();
    const { status, body } = refusal(result);
    return c.body(body, status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  };
}

export interface NodeGuardOptions {
  /** Send the token in an HttpOnly cookie with the pages (an HTML request that passed): how the viewer gets it unasked. */
  setCookie?: boolean;
}

/** The cookie that gives a page its token: not readable by scripts, not sent cross-site, and only to the API's paths. */
export const tokenCookie = (context: GuardContext): string => `${cookieName(context.port)}=${context.token}; HttpOnly; SameSite=Strict; Path=/__api`;

/**
 * The guard as a connect middleware, for Vite's dev server: `server.middlewares.use(nodeGuard(...))` before everything
 * else, so the pages, Vite's own files and the API all pass it.
 */
export function nodeGuard(source: GuardSource, { setCookie = false }: NodeGuardOptions = {}) {
  return (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void): void => {
    const context = resolveSource(source);
    const path = req.url ?? '';
    const result: GuardResult = context
      ? checkRequest({ host: req.headers.host, origin: req.headers.origin, authorization: req.headers.authorization, cookie: req.headers.cookie, path }, context)
      : { ok: false, status: 403, code: 'host' };
    if (!result.ok) {
      const { status, body } = refusal(result);
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'no-store');
      res.end(body);
      return;
    }
    if (setCookie && context && (req.method === 'GET' || req.method === 'HEAD') && String(req.headers.accept ?? '').includes('text/html') && !isApi(path)) {
      const existing = res.getHeader('set-cookie');
      res.setHeader('set-cookie', [...(Array.isArray(existing) ? existing : existing ? [String(existing)] : []), tokenCookie(context)]);
    }
    next();
  };
}
