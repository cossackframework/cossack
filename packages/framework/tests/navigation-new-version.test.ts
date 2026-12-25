// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const pages = vi.hoisted(() => ({ registry: { pages: {}, layouts: {}, loadings: {}, handlers: [] } as Record<string, any> }));
vi.mock('virtual:cossack-pages', () => ({ default: pages.registry }));
vi.mock('virtual:cossack-lang', () => ({ supportedLocales: [], defaultLocale: 'en', loadCatalog: async () => ({}) }));

const OLD = 'assets/entry-client-old.js', NEW = 'assets/entry-client-new.js';
const page = (route: string, build: string) => `<script type="application/json" data-build="${build}" id="cossack-state">${JSON.stringify({ routePath: route, pathname: route, public: {} })}</script>`;
const load = { assign: vi.fn(), replace: vi.fn(), reload: vi.fn() };
let navigate: (url: string, options?: Record<string, unknown>) => Promise<{ outcome: string }>;
let updateUrlState: (source: string, build: (url: string) => string, isCurrent: () => boolean) => Promise<{ outcome: string }>;

beforeEach(async () => {
  vi.resetModules();
  const { Client, Cossack } = await import('@cossackframework/core');
  const { html } = await import('@cossackframework/renderer');
  class Page extends Cossack { override render() { return html`<p>page</p>`; } }
  class App extends Cossack { current: any; @Client() setCurrentPage(next: any) { this.current = next; } override render() { return html`<main>app</main>`; } }
  for (const route of ['start', 'next']) pages.registry.pages[`/src/pages/${route}/index.ts`] = async () => ({ default: Page });
  window.history.replaceState({}, '', '/start');
  document.head.innerHTML = page('/start', OLD);
  document.body.innerHTML = '<div id="app"></div>';
  window.__INITIAL_STATE__ = undefined;
  const { createClientApp } = await import('../src/client/app');
  navigate = (await createClientApp({ container: '#app', AppComponent: App as never }))!.navigate as typeof navigate;
  updateUrlState = Cossack._onUpdateUrlState as never;
  const real = window.location;
  vi.stubGlobal('location', new Proxy({}, { get: (_target, key) => key in load ? load[key as keyof typeof load] : Reflect.get(real, key, real) }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('loads the next page in full after a deploy', async () => {
  const seen = vi.fn();
  document.addEventListener('cossack:new-version', seen);
  const fetch = vi.fn(async () => Object.defineProperty(new Response(page('/next', NEW)), 'url', { value: 'http://localhost:3000/next?tab=1' }));
  vi.stubGlobal('fetch', fetch);
  await navigate('/next?tab=1#row');
  expect(seen).toHaveBeenCalledTimes(1);
  expect(load.assign.mock.calls).toEqual([[expect.stringMatching(/\/next\?tab=1#row$/)]]);
  await navigate('/next', { history: 'replace' });
  expect(load.replace).toHaveBeenCalledTimes(1);
  await navigate('/next', { navigationType: 'traverse' });
  expect(load.reload).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps the page and its input when only the query changes', async () => {
  vi.stubGlobal('fetch', async () => new Response(page('/start', NEW)));
  await updateUrlState(window.location.href, () => '/start?page=2', () => true);
  for (const method of Object.values(load)) expect(method).not.toHaveBeenCalled();
});

it('changes pages without a full load when the version is the same', async () => {
  vi.stubGlobal('fetch', async () => new Response(page('/next', OLD)));
  expect((await navigate('/next')).outcome).toBe('completed');
  for (const method of Object.values(load)) expect(method).not.toHaveBeenCalled();
});
