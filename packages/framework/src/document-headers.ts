import type { Context, Next } from 'hono';

/** Headers for each HTML page. A header that the application sets itself stays as it is. */
export async function documentHeaders(c: Context, next: Next): Promise<void> {
  await next();
  const { headers } = c.res;
  if (!headers.get('content-type')?.toLowerCase().startsWith('text/html')) return;
  const missing: [string, string][] = [];
  if (!headers.has('x-content-type-options')) missing.push(['X-Content-Type-Options', 'nosniff']);
  if (!headers.has('referrer-policy')) missing.push(['Referrer-Policy', 'strict-origin-when-cross-origin']);
  if (!headers.has('x-frame-options') && !headers.get('content-security-policy')?.includes('frame-ancestors')) missing.push(['X-Frame-Options', 'SAMEORIGIN']);
  if (!missing.length) return;
  try { for (const [name, value] of missing) headers.set(name, value); }
  catch {
    // The headers of a response from fetch() are read-only.
    const { body, status, statusText } = c.res;
    const changed = new Headers(headers);
    for (const [name, value] of missing) changed.set(name, value);
    c.res = undefined;
    c.res = new Response(body, { status, statusText, headers: changed });
  }
}
