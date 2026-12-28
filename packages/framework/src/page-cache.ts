import type { Context } from 'hono';
import type { PageCacheOptions } from '@cossackframework/core';
import { NAVIGATION_HEADER } from './navigation-page.js';

/** Cookies of analytics, advertising and Cloudflare do not change a page. `CF_Authorization` is a sign-in, so it is not here. */
const IGNORED_COOKIE = /^(?:_ga(?:_.*)?|_gid|_gat(?:_.*)?|_gcl_.*|__utm.*|_fbp|_fbc|_clck|_clsk|_hj.*|_pk_.*|__cf_bm|__cflb|__cfruid|__cfseq|_cfuvid|cf_clearance)$/;

const hasOwnCookie = (header = '') =>
  header.split(';').map(pair => pair.split('=', 1)[0]!.trim()).some(name => name !== '' && !IGNORED_COOKIE.test(name));

export interface PageStore {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}

/** Answers visitors without cookies from the store, and marks the page so that a CDN can keep it. */
export async function cachedPage(
  c: Context, options: PageCacheOptions, version: string, store: PageStore | undefined, render: () => Promise<Response>,
): Promise<Response> {
  const method = c.req.method;
  if ((method !== 'GET' && method !== 'HEAD') || c.get('user') || c.req.header('authorization') || hasOwnCookie(c.req.header('cookie'))) return render();

  const navigation = c.req.header(NAVIGATION_HEADER) !== undefined;
  const { seconds, staleSeconds = 0 } = options;
  const shared = `public, max-age=0, s-maxage=${seconds}${staleSeconds ? `, stale-while-revalidate=${staleSeconds}` : ''}`;
  const url = new URL(c.req.url);
  url.searchParams.set('__cossack_page', `${version}${navigation ? '-state' : ''}`);
  const key = url.href;

  const stored = await store?.match(key).catch(() => undefined);
  if (stored) {
    c.header('Content-Type', stored.headers.get('Content-Type') ?? 'text/html; charset=utf-8');
    c.header('Cache-Control', navigation ? 'private, no-store' : shared);
    return c.body(stored.body as ReadableStream);
  }

  const response = await render();
  // Another visitor must not get the cookies or the nonce of this response.
  if (response.status !== 200 || c.get('user') || response.headers.has('Set-Cookie') || c.get('secureHeadersNonce') ||
    (!navigation && response.headers.has('Cache-Control'))) return response;
  if (!navigation) response.headers.set('Cache-Control', shared);
  if (store && method === 'GET') {
    const copy = new Response(response.clone().body, { headers: {
      'Content-Type': response.headers.get('Content-Type') ?? 'text/html; charset=utf-8', 'Cache-Control': `public, s-maxage=${seconds}` } });
    const saved = store.put(key, copy).catch(() => {});
    try { c.executionCtx.waitUntil(saved); } catch { await saved; }
  }
  return response;
}
