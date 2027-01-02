import 'reflect-metadata';
import { beforeAll, expect, it, vi } from 'vitest';
import { Cossack, Page, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const { registry } = vi.hoisted(() => ({ registry: {
  pages: {} as Record<string, unknown>, layouts: {} as Record<string, unknown>, loadings: {} as Record<string, unknown>,
} }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ default: {}, requirements: {}, environment: undefined }));

class Skeleton extends Cossack {
  render() { return html`<p>skeleton</p>`; }
}

@Page({ transport: 'http' })
class HomePage extends Cossack {
  @State() status = 'initial';
  async init() { this.status = 'loaded by init'; }
  render() { return html`<main>${this.status}</main>`; }
}

registry.pages['/src/pages/app/index.ts'] = { default: HomePage };
registry.loadings['/src/pages/app/loading.ts'] = { default: Skeleton };

let createApp: typeof import('../src/router').createApp;
beforeAll(async () => {
  ({ createApp } = await import('../src/router'));
});

const env = { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };

it('runs init() during SSR when a loading.ts file sits next to the page', async () => {
  const response = await createApp().request('/app', undefined, env);
  expect(response.status).toBe(200);
  const document = await response.text();
  expect(document).toContain('loaded by init');
  expect(document).not.toContain('skeleton');
});
