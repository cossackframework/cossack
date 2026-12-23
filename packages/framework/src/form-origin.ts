import type { Context, Handler } from 'hono';

/** With `Referrer-Policy: no-referrer`, a form on the same origin sends `Origin: null`. */
export function isSameOriginRequest(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (site === 'same-origin' || site === 'none') return true;
  if (site !== undefined && site !== 'same-site') return false;
  const origin = request.headers.get('origin');
  if (origin === null) return true;
  let url: URL;
  try { url = new URL(request.url); } catch { return false; }
  if (origin === url.origin) return true;
  return request.headers.get('x-forwarded-proto')?.toLowerCase() === 'https' && origin === `https://${url.host}`;
}

/** Content types that another site can post without a CORS preflight. */
function isSimpleBody(request: Request): boolean {
  const type = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  return !type || type === 'application/x-www-form-urlencoded' || type === 'multipart/form-data' || type === 'text/plain';
}

/** Refuses forms from other sites. `@Page({ allowCrossSiteForms: true })` turns this off. */
export function refuseCrossSiteForms(handler: Handler): Handler {
  return async (c: Context, next) => {
    if (c.req.method === 'POST' && isSimpleBody(c.req.raw) && !isSameOriginRequest(c.req.raw)) {
      return c.json({ error: 'A form on another site cannot post to this page.', code: 'COSSACK_CROSS_SITE_REQUEST' }, 403);
    }
    return handler(c, next);
  };
}
