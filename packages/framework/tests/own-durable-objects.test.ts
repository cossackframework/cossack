import 'reflect-metadata';
import { beforeAll, expect, it, vi } from 'vitest';
import { Cossack, Page, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, unknown>, layouts: {}, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ default: {}, requirements: {}, environment: undefined }));

@Page({ transport: 'durable-object', stateful: true })
class CounterPage extends Cossack {
  @State() count = 0;
  @State() started = false;
  async init() { this.count = 0; this.started = true; }
  render() { return html`<main>${this.count}/${String(this.started)}</main>`; }
}
@Page({ transport: 'http' })
class NamedPage extends Cossack { render() { return html`<p>named</p>`; } }
registry.pages['/src/pages/counter/index.ts'] = { default: CounterPage };
registry.pages['/src/pages/named/index.ts'] = { NamedPage };

const namespace = (state: unknown) => ({ idFromName: (name: string) => name, get: () => ({ fetch: async () => Response.json(state) }) });
const context = (exports: Record<string, unknown>) => ({ waitUntil() {}, passThroughOnException() {}, props: {}, exports }) as unknown as ExecutionContext;

let createApp: typeof import('../src/router').createApp;
beforeAll(async () => { ({ createApp } = await import('../src/router')); });
const text = async (env: object, exports = {}) => (await (await createApp().request('/counter', undefined, env, context(exports))).text())
  .replace(/<!--.*?-->/g, '').match(/<main>(.*?)<\/main>/)?.[1];

it('opens the objects that the Worker exports', async () => {
  expect(await text({}, { AppDurableObject: namespace({ public: { count: 7, started: true } }) })).toBe('7/true');
});

it('keeps a binding of the configuration', async () => {
  expect(await text({ COSSACK_OBJECT: namespace({ public: { count: 3 } }) }, { AppDurableObject: namespace({ public: { count: 7 } }) })).toBe('3/false');
});

it('runs init() while the object has no stored state', async () => {
  expect(await text({}, { AppDurableObject: namespace({ public: {} }) })).toBe('0/true');
});

it('names a page class that is not the default export', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect((await createApp().request('/named', undefined, {}, context({}))).status).toBe(404);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('/src/pages/named/index.ts: write `export default class NamedPage`'));
});
