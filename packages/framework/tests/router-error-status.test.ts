import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { createApp } from '../src/router';

describe('router error status codes', () => {
  const app = createApp();

  it('returns HTTP 404 for a non-existent route', async () => {
    const res = await app.request('/this-page-does-not-exist-xyz');

    expect(res.status).toBe(404);
  });

  it('renders the custom 404 page (HTML, not plain text) for non-existent routes', async () => {
    const res = await app.request('/this-page-does-not-exist-xyz');

    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);

    const html = await res.text();
    expect(html).toContain('404');
    expect(html).toContain('<script type="module"');
  });

  it('returns HTTP 404 for /error (not a routable page)', async () => {
    const res = await app.request('/error');

    expect(res.status).toBe(404);
  });

  it('falls back to nearest 404 page for nested non-existent routes', async () => {
    const res = await app.request('/some/deep/nested/non-existent/path');

    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain('404');
  });

  it('returns a valid content-type header on 404 responses', async () => {
    const res = await app.request('/missing');

    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
  });
});
