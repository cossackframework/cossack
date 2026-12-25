// @vitest-environment jsdom
import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientState, Component, Cossack, Page } from '@cossackframework/core';
import { component, html, renderToString } from '@cossackframework/renderer';

const { registry } = vi.hoisted(() => ({
  registry: { pages: {} as Record<string, any>, layouts: {} as Record<string, any>, loadings: {} },
}));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-lang', () => ({ supportedLocales: [], defaultLocale: 'en', loadCatalog: async () => ({}) }));

let renders: string[] = [];
let mounted: string[] = [];
let navigated: string[] = [];
let clock = 0;
/** How long each component takes to render, on the clock that hydration reads. */
let cost = 0;
let yields = 0;
let broken = false;

@Component()
class Leaf extends Cossack {
  declare props: { name: string };
  @ClientState() clicks = 0;
  onMount() {
    if (broken && this.props.name === 'b') throw new Error('leaf failed');
    mounted.push(this.props.name);
  }
  onNavigateComplete() { navigated.push(this.props.name); }
  render() {
    renders.push(this.props.name);
    clock += cost;
    return html`<button id=${this.props.name} @click=${() => { this.clicks++; }}>${this.clicks}</button>`;
  }
}
@Component()
class Branch extends Cossack {
  render() { renders.push('branch'); clock += cost; return html`<div>${component(Leaf, { name: 'inner' })}</div>`; }
}
// The server and the browser make the same HTML.
const shell = (children: unknown) => html`<div id="shell">${children}</div>`;
const home = () => html`<main>${component(Leaf, { name: 'a' })}${component(Leaf, { name: 'b' })}${component(Branch, {})}</main>`;
@Page({ transport: 'http' })
class App extends Cossack { render() { renders.push('app'); return shell(this.children); } }
@Page({ transport: 'http' })
class Home extends Cossack {
  render() { renders.push('page'); return home(); }
}
@Page({ transport: 'http' })
class Next extends Cossack { render() { return html`<main id="next">next</main>`; } }
registry.pages['/src/pages/index.ts'] = async () => ({ default: Home });
registry.pages['/src/pages/next/index.ts'] = async () => ({ default: Next });

const { computeRouteIds } = await import('../src/route-ids');
const { routePathToIdMap } = computeRouteIds(Object.keys(registry.pages), []);
const { createClientApp } = await import('../src/client/app');

function payload(pathname: string, file: string) {
  const metadata = (componentId: string) => ({ componentId, pathname, url: pathname, params: {} });
  return {
    public: {}, metadata: metadata('page'), routePath: pathname, componentPath: file, componentRouteId: routePathToIdMap.get(file),
    appRouteId: 'cossack_app', pathname, channels: ['global'], transport: 'http', _layout_stack: [],
    _app_state: { public: {}, metadata: metadata('App') }, runtime: { platform: 'web' },
  };
}

let ready: Array<{ navigationType: string; renders: number }> = [];
const onReady = (event: Event) => ready.push({ navigationType: (event as CustomEvent).detail.navigationType, renders: renders.length });
const settle = () => vi.waitFor(() => { if (!ready.length) throw new Error('not ready'); });

beforeEach(() => {
  [renders, mounted, navigated, ready] = [[], [], [], []];
  [clock, cost, yields, broken] = [0, 0, 0, false];
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('scheduler', { yield: () => { yields++; return new Promise<void>(resolve => setTimeout(resolve)); } });
  window.history.replaceState({}, '', '/');
  document.body.innerHTML = '<div id="app"></div>';
  document.getElementById('app')!.innerHTML = renderToString(shell(home()), { hydrate: true });
  window.__INITIAL_STATE__ = payload('/', '/src/pages/index.ts') as any;
  [renders, mounted] = [[], []];
  document.addEventListener('cossack:ready', onReady);
});
afterEach(() => {
  document.removeEventListener('cossack:ready', onReady);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  (globalThis as any).__cossack_invalidatePageCache?.();
});

describe('the first load in the browser', () => {
  it('renders each component once and keeps the HTML of the server', async () => {
    const button = document.getElementById('inner');
    expect(button, 'server HTML').toBeTruthy();
    await createClientApp({ container: '#app', AppComponent: App });
    await settle();
    expect(renders.toSorted()).toEqual(['a', 'app', 'b', 'branch', 'inner', 'page']);
    expect(document.getElementById('inner')).toBe(button);
    expect(yields).toBe(0);
  });

  it('gives the browser a turn between slow components, and is ready after the last one', async () => {
    cost = 50;
    await createClientApp({ container: '#app', AppComponent: App });
    await settle();
    expect(yields).toBeGreaterThanOrEqual(3);
    expect(ready).toEqual([{ navigationType: 'initial', renders: 6 }]);
    expect(renders.toSorted()).toEqual(['a', 'app', 'b', 'branch', 'inner', 'page']);
    document.getElementById('inner')!.click();
    await vi.waitFor(() => expect(document.getElementById('inner')!.textContent).toBe('1'));
    await vi.waitFor(() => expect(navigated.toSorted()).toEqual(['a', 'b', 'inner']));
  });

  it('starts the app and is ready when one component fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    [cost, broken] = [50, true];
    const app = await createClientApp({ container: '#app', AppComponent: App });
    await settle();
    expect(app).toBeDefined();
    expect(errors).toHaveBeenCalledWith('Error during update:', expect.objectContaining({ message: 'leaf failed' }));
  });

  it('sends one event when a navigation ends before hydration does', async () => {
    cost = 50;
    const turns: Array<() => void> = [];
    vi.stubGlobal('scheduler', { yield: () => new Promise<void>(resolve => { turns.push(resolve); }) });
    const app = (await createClientApp({ container: '#app', AppComponent: App }))!;
    expect(ready).toEqual([]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      `<title>next</title><script type="application/json" id="cossack-state">${JSON.stringify(payload('/next', '/src/pages/next/index.ts'))}</script>`)));
    expect((await app.navigate('/next')).outcome).toBe('completed');
    while (turns.length) { turns.shift()!(); await new Promise(resolve => setTimeout(resolve)); }
    expect(document.getElementById('next')?.textContent).toBe('next');
    expect(ready.map(event => event.navigationType)).toEqual(['push']);
    expect(renders).not.toContain('inner');
  });
});
