// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { component, html, render } from '@cossackframework/renderer';
import { ClientState, Component, Cossack, On } from '@cossackframework/core';
import { notifyComponents } from '../src/client/notify-components';

const calls: string[] = [];

@Component()
class Leaf extends Cossack {
  @On('navigate-complete') track(path: string) { calls.push(`leaf:${path}`); }
  render() { return html`<i>leaf</i>`; }
}

@Component()
class Middle extends Cossack {
  render() { return html`<b>${component(Leaf)}</b>`; }
}

@Component()
class Header extends Cossack {
  @ClientState() path = '';
  onNavigateComplete(path: string) { calls.push(`header:${path}`); this.path = path; }
  render() { return html`<nav>${this.path}</nav>${component(Middle)}`; }
}

@Component()
class Broken extends Cossack {
  onNavigateComplete() { throw new Error('broken hook'); }
  render() { return html`<u></u>`; }
}

@Component()
class Root extends Cossack {
  open = true;
  render() { return html`<div>${component(Broken)}${this.open ? component(Header) : null}</div>`; }
}

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  calls.length = 0;
  container = document.createElement('div');
  root = new Root();
  root.addRenderListener(output => render(output as never, container));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

it('reaches nested components that have not rendered yet, parents first', async () => {
  void root.requestUpdate();
  await notifyComponents([root], '/docs', () => true);
  expect(calls).toEqual(['header:/docs', 'leaf:/docs']);
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining('onNavigateComplete() of Broken'), expect.any(Error));
  await vi.waitFor(() => expect(container.querySelector('nav')!.textContent).toBe('/docs'));
});

it('skips removed components and stops when a newer navigation starts', async () => {
  void root.requestUpdate();
  await notifyComponents([root], '/a', () => true);
  calls.length = 0;
  await notifyComponents([root], '/b', () => false);
  expect(calls).toEqual([]);
  root.open = false;
  void root.requestUpdate();
  await notifyComponents([root], '/c', () => true);
  expect(calls).toEqual([]);
});
