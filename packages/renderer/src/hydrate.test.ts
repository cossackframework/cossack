import { describe, it, expect, vi } from 'vitest';
import { html, renderToString, render, hydrate, unsafeHTML } from './cossack-html';
import { bind, live, repeat, key } from './directives';
import { CossackElement } from './cossack-element';

const ssrContainer = (result: ReturnType<typeof html>) => {
  const container = document.createElement('div');
  container.innerHTML = renderToString(result, { hydrate: true });
  return container;
};

describe('SSR hydrate markers', () => {
  it('does NOT emit markers by default (backwards compatible)', () => {
    expect(renderToString(html`<div>Hello ${'World'}</div>`)).toBe('<div>Hello World</div>');
  });

  it('emits node-position markers when { hydrate: true }', () => {
    const out = renderToString(html`<div>Hello ${'World'}</div>`, { hydrate: true });
    expect(out).toBe('<div>Hello <!--CRP_0-->World<!--/CRP--></div>');
  });

  it('emits markers for multiple node positions', () => {
    const out = renderToString(html`<div>${'a'}<span>${'b'}</span></div>`, { hydrate: true });
    expect(out).toBe('<div><!--CRP_0-->a<!--/CRP--><span><!--CRP_1-->b<!--/CRP--></span></div>');
  });

  it('keeps attributes clean (no markers in attribute values)', () => {
    const out = renderToString(html`<div class="btn ${'active'}">x</div>`, { hydrate: true });
    expect(out).toBe('<div class="btn active">x</div>');
  });

  it('emits nested markers for nested templates', () => {
    const inner = html`<b>${'x'}</b>`;
    const out = renderToString(html`<div>${inner}</div>`, { hydrate: true });
    expect(out).toBe('<div><!--CRP_0--><b><!--CRP_0-->x<!--/CRP--></b><!--/CRP--></div>');
  });

  it('suppresses the `ref` directive attribute (no malformed `ref=` in output)', () => {
    const refObj = { value: undefined } as any;
    const out = renderToString(html`<input ref=${refObj} class="x" />`, { hydrate: true });
    expect(out).not.toContain('ref');
    expect(out).toBe('<input class="x" />');
  });
});

describe('hydrate() — DOM preservation', () => {
  it('preserves existing element nodes (same node identity)', () => {
    const container = ssrContainer(html`<div class="static">Hello</div>`);
    const originalDiv = container.querySelector('div')!;
    const originalText = originalDiv.firstChild!;
    expect(originalDiv).toBeTruthy();

    hydrate(html`<div class="static">Hello</div>`, container);

    expect(container.querySelector('div')).toBe(originalDiv);
    expect(container.querySelector('div')!.firstChild).toBe(originalText);
  });

  it('preserves nodes for nested static structure', () => {
    const container = ssrContainer(html`<ul><li>a</li><li>b</li></ul>`);
    const li0 = container.querySelectorAll('li')[0];
    const li1 = container.querySelectorAll('li')[1];

    hydrate(html`<ul><li>a</li><li>b</li></ul>`, container);

    expect(container.querySelectorAll('li')[0]).toBe(li0);
    expect(container.querySelectorAll('li')[1]).toBe(li1);
  });

  it('binds dynamic attributes to existing elements without recreating them', () => {
    const container = ssrContainer(html`<div class="btn active">x</div>`);
    const div = container.querySelector('div')!;

    hydrate(html`<div class="btn ${'active'}">x</div>`, container);

    expect(container.querySelector('div')).toBe(div);
    expect(div.getAttribute('class')).toBe('btn active');
  });

  it('updates dynamic attributes after hydration', () => {
    const container = ssrContainer(html`<div class="btn active">x</div>`);

    function tpl(v: string) {
      return html`<div class="btn ${v}">x</div>`;
    }
    hydrate(tpl('active'), container);
    expect(container.querySelector('div')!.getAttribute('class')).toBe('btn active');

    render(tpl('disabled'), container);
    expect(container.querySelector('div')!.getAttribute('class')).toBe('btn disabled');
  });

  it('preserves text interpolation nodes', () => {
    const container = ssrContainer(html`<div>Hello ${'World'}</div>`);
    hydrate(html`<div>Hello ${'World'}</div>`, container);
    expect(container.querySelector('div')!.textContent).toBe('Hello World');
  });

  it('updates interpolated text after hydration', () => {
    const container = ssrContainer(html`<div>Hello ${'World'}</div>`);
    hydrate(html`<div>Hello ${'World'}</div>`, container);

    render(html`<div>Hello ${'Cossack'}</div>`, container);
    expect(container.querySelector('div')!.textContent).toBe('Hello Cossack');
  });

  it('hydrates nested templates preserving the subtree', () => {
    const inner = (v: string) => html`<b>${v}</b>`;
    const outer = (v: string) => html`<div>${inner(v)}</div>`;
    const container = ssrContainer(outer('x'));
    const bold = container.querySelector('b')!;

    hydrate(outer('x'), container);

    expect(container.querySelector('b')).toBe(bold);
    expect(bold.textContent).toBe('x');

    render(outer('y'), container);
    expect(container.querySelector('b')).toBe(bold);
    expect(bold.textContent).toBe('y');
  });

  it('falls back to a full render when the DOM does not match the template', () => {
    const container = document.createElement('div');
    container.innerHTML = '<p>unrelated</p>';

    expect(() => hydrate(html`<div class="btn ${'active'}">x</div>`, container)).not.toThrow();
    expect(container.querySelector('div')!.getAttribute('class')).toBe('btn active');
  });

  it('reports a typed root mismatch without logging rendered text', () => {
    const container = document.createElement('div');
    container.innerHTML = '<div>PRIVATE_HYDRATION_VALUE</div>';
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      hydrate(html`<div>${'client value'}</div>`, container);
      const diagnostic = warning.mock.calls.map(([value]) => value)
        .find((value: any) => value?.event === 'cossack.hydration.mismatch');
      expect(diagnostic).toMatchObject({ event: 'cossack.hydration.mismatch', boundary: 'root',
        category: 'node-type', path: expect.stringContaining('div[0]'), expected: 'comment', actual: 'text',
        action: 'full-render-fallback' });
      expect(JSON.stringify(diagnostic)).not.toContain('PRIVATE_HYDRATION_VALUE');
    } finally {
      warning.mockRestore();
    }
    expect(container.querySelector('div')!.textContent).toBe('client value');
  });

  it('falls back when the existing DOM has extra nodes beyond the template', () => {
    const container = document.createElement('div');
    container.innerHTML = '<div>Hello</div><span>extra</span>';

    expect(() => hydrate(html`<div>Hello</div>`, container)).not.toThrow();
    expect(container.querySelector('span')).toBeNull();
    expect(container.querySelector('div')!.textContent).toBe('Hello');
  });

  it('falls back to render when container is empty', () => {
    const container = document.createElement('div');
    hydrate(html`<div>${'hi'}</div>`, container);
    expect(container.querySelector('div')!.textContent).toBe('hi');
  });

  it('tolerates whitespace differences (minified SSR vs unminified template)', () => {
    const container = document.createElement('div');
    container.innerHTML = '<ul><li>a</li><li>b</li></ul>';
    const li0 = container.querySelectorAll('li')[0];
    const li1 = container.querySelectorAll('li')[1];

    hydrate(html`<ul>
      <li>a</li>
      <li>b</li>
    </ul>`, container);

    expect(container.querySelectorAll('li')[0]).toBe(li0);
    expect(container.querySelectorAll('li')[1]).toBe(li1);
  });

  it('hydrates a node-position value that is itself a template with top-level markers', () => {
    const inner = (v: string) => html`${v} - text`;
    const outer = (v: string) => html`<div>${inner(v)}</div>`;
    const container = ssrContainer(outer('a'));

    hydrate(outer('a'), container);
    expect(container.querySelector('div')!.textContent).toBe('a - text');

    render(outer('b'), container);
    expect(container.querySelector('div')!.textContent).toBe('b - text');
  });
});

describe('hydrate() — components & lists (adoption)', () => {
  it('adopts a component subtree (preserves the SSR element node)', async () => {
    let rendered = 0;
    class Badge extends CossackElement {
      render() {
        rendered++;
        return html`<span class="badge">new</span>`;
      }
    }
    const embed = () => html`<div>${{ _type: 'COMPONENT', clazz: Badge, props: {}, children: null } as any}</div>`;
    const container = document.createElement('div');
    container.innerHTML = renderToString(embed(), { hydrate: true });
    const ssrSpan = container.querySelector('span.badge')!;

    hydrate(embed(), container);
    await Promise.resolve();
    await Promise.resolve();

    expect(container.querySelector('span.badge')).toBe(ssrSpan);
    expect(ssrSpan.textContent).toBe('new');
  });

  it('reports nested component fallbacks with component identity and no rendered text', async () => {
    class AccountSummary extends CossackElement {
      render() { return html`<span>fresh</span>`; }
    }
    const embed = () => html`<section>${{ _type: 'COMPONENT', clazz: AccountSummary, props: {}, children: null } as any}</section>`;
    const container = document.createElement('div');
    container.innerHTML = renderToString(embed(), { hydrate: true });
    container.querySelector('span')!.outerHTML = '<p>PRIVATE_COMPONENT_VALUE</p>';
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      hydrate(embed(), container);
      await Promise.resolve();
      await Promise.resolve();
      const diagnostic = warning.mock.calls.map(([value]) => value)
        .find((value: any) => value?.event === 'cossack.hydration.mismatch' && value.boundary === 'component');
      expect(diagnostic).toMatchObject({ event: 'cossack.hydration.mismatch', boundary: 'component',
        component: 'AccountSummary', category: 'element-tag', expected: '<span>', actual: '<p>',
        action: 'full-render-fallback' });
      expect(JSON.stringify(diagnostic)).not.toContain('PRIVATE_COMPONENT_VALUE');
    } finally {
      warning.mockRestore();
    }
    expect(container.querySelector('span')?.textContent).toBe('fresh');
  });

  it('adopts array items (preserves each SSR item node)', () => {
    const list = (vals: string[]) => html`<ul>${vals.map((v) => html`<li>${v}</li>`)}</ul>`;
    const container = document.createElement('div');
    container.innerHTML = renderToString(list(['a', 'b']), { hydrate: true });
    const ssrItems = Array.from(container.querySelectorAll('li'));

    hydrate(list(['a', 'b']), container);
    const after = container.querySelectorAll('li');
    expect(after.length).toBe(2);
    expect(after[0]).toBe(ssrItems[0]);
    expect(after[1]).toBe(ssrItems[1]);
    expect(after[0].textContent).toBe('a');
  });

  it('updates an adopted array (append / remove items reconcile in place)', () => {
    const list = (vals: string[]) => html`<ul>${vals.map((v) => html`<li>${v}</li>`)}</ul>`;
    const container = document.createElement('div');
    container.innerHTML = renderToString(list(['a', 'b']), { hydrate: true });
    hydrate(list(['a', 'b']), container);
    const item0 = container.querySelectorAll('li')[0];

    render(list(['a', 'b', 'c']), container);
    const after = container.querySelectorAll('li');
    expect(after.length).toBe(3);
    expect(after[0]).toBe(item0);
    expect(after[2].textContent).toBe('c');
  });

  it('adopts a `repeat()` list (preserves items, tracks keys)', () => {
    const container = document.createElement('div');
    const tpl = (items: { k: number; v: string }[]) =>
      html`<ul>${repeat(items, (i) => i.k, (i) => html`<li>${i.v}</li>`)}</ul>`;
    const data = [{ k: 1, v: 'a' }, { k: 2, v: 'b' }];
    container.innerHTML = renderToString(tpl(data), { hydrate: true });
    const ssrItems = Array.from(container.querySelectorAll('li'));

    hydrate(tpl(data), container);
    const after = container.querySelectorAll('li');
    expect(after.length).toBe(2);
    expect(after[0]).toBe(ssrItems[0]);
    expect(after[1]).toBe(ssrItems[1]);
  });

  it('adopts a `key()` region (preserves the SSR subtree)', () => {
    const tpl = (k: unknown, v: string) => html`<div>${key(k, html`<b>${v}</b>`)}</div>`;
    const container = document.createElement('div');
    container.innerHTML = renderToString(tpl('stable', 'x'), { hydrate: true });
    const ssrBold = container.querySelector('b')!;

    hydrate(tpl('stable', 'x'), container);
    expect(container.querySelector('b')).toBe(ssrBold);
    expect(ssrBold.textContent).toBe('x');
  });

  it('adopts unsafeHTML (keeps the SSR-parsed nodes)', () => {
    const tpl = (raw: string) => html`<div>${unsafeHTML(raw)}</div>`;
    const container = document.createElement('div');
    container.innerHTML = renderToString(tpl('<b>raw</b>'), { hydrate: true });
    const ssrBold = container.querySelector('b')!;

    hydrate(tpl('<b>raw</b>'), container);
    expect(container.querySelector('b')).toBe(ssrBold);
    expect(ssrBold.textContent).toBe('raw');
  });

  it('falls back to rebuild when the array length differs from SSR', () => {
    const list = (vals: string[]) => html`<ul>${vals.map((v) => html`<li>${v}</li>`)}</ul>`;
    const container = document.createElement('div');
    container.innerHTML = renderToString(list(['a', 'b']), { hydrate: true });

    expect(() => hydrate(list(['a', 'b', 'c']), container)).not.toThrow();
    expect(container.querySelectorAll('li').length).toBe(3);
  });
});

describe('mount() with hydration', () => {
  it('hydrates on first render then reconciles on updates', async () => {
    class Counter extends CossackElement {
      n = 0;
      render() {
        return html`<button class="cnt">Count: ${this.n}</button>`;
      }
    }
    const ssrEl = document.createElement('div');
    const tmp = new Counter();
    ssrEl.innerHTML = renderToString(tmp.render()!, { hydrate: true });
    const btn = ssrEl.querySelector('button')!;

    const inst = new Counter();
    inst.mount(ssrEl, true);
    await Promise.resolve();
    await Promise.resolve();
    expect(ssrEl.querySelector('button')).toBe(btn);
    expect(btn.textContent).toBe('Count: 0');

    inst.n = 5;
    await inst.requestUpdate();
    expect(ssrEl.querySelector('button')).toBe(btn);
    expect(btn.textContent).toBe('Count: 5');
  });
});

describe('input before hydration', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const mount = (view: () => ReturnType<typeof html>, act: (container: HTMLElement) => void) => {
    const container = ssrContainer(view());
    document.body.append(container);
    act(container);
    hydrate(view(), container);
    return container;
  };

  it('keeps typed text and tells the handler', async () => {
    let name = 'server';
    const events: string[] = [];
    const view = () => html`<input .value=${name} @input=${(e: Event) => { name = (e.target as HTMLInputElement).value; events.push('input'); }} @change=${() => events.push('change')}><textarea .value=${'x'}></textarea>`;
    const container = mount(view, (root) => { root.querySelector('input')!.value = 'typed'; });
    const input = container.querySelector('input')!;
    expect(input.value).toBe('typed');
    await tick();
    expect([name, events]).toEqual(['typed', ['input', 'change']]);
    render(view(), container);
    expect([input.value, container.querySelector('textarea')!.value]).toEqual(['typed', 'x']);
    name = 'reset';
    render(view(), container);
    expect(input.value).toBe('reset');
    container.remove();
  });

  it('keeps live(), bind(), spread, checkbox, radio and select input', async () => {
    const state = { text: 'a', color: 'red' } as any;
    let picked = 'one', on = true, spread = 's', liveText = 'l';
    const view = () => html`<input id="bind" .value=${bind(state, 'text')}>
      <input id="live" .value=${live(liveText)} @input=${(e: any) => { liveText = e.target.value; }}>
      <input id="spread" ...=${{ '.value': spread, '@input': (e: any) => { spread = e.target.value; } }}>
      <input id="check" type="checkbox" .checked=${on} @change=${(e: any) => { on = e.target.checked; }}>
      <input id="one" type="radio" name="r" .checked=${picked === 'one'} @change=${() => { picked = 'one'; }}>
      <input id="two" type="radio" name="r" .checked=${picked === 'two'} @change=${() => { picked = 'two'; }}>
      <select id="select" .value=${bind(state, 'color')}><option value="red">r</option><option value="blue">b</option></select>`;
    const container = mount(view, (root) => {
      for (const id of ['bind', 'live', 'spread']) root.querySelector<HTMLInputElement>(`#${id}`)!.value = `${id}-typed`;
      root.querySelector<HTMLInputElement>('#check')!.checked = false;
      root.querySelector<HTMLInputElement>('#two')!.checked = true;
      root.querySelector<HTMLSelectElement>('select')!.value = 'blue';
    });
    await tick();
    expect({ ...state, picked, on, spread, liveText }).toMatchObject({ text: 'bind-typed', color: 'blue', picked: 'two', on: false, spread: 'spread-typed', liveText: 'live-typed' });
    render(view(), container);
    await tick();
    expect(container.querySelector<HTMLSelectElement>('select')!.value).toBe('blue');
    expect(container.querySelector<HTMLInputElement>('#two')!.checked).toBe(true);
    container.remove();
  });

  it('sends no event for untouched fields', async () => {
    const handler = vi.fn();
    const container = mount(() => html`<div @input=${handler} @change=${handler}><input .value=${'a'}><input type="checkbox" .checked=${true}><select .value=${'2'}><option value="1">1</option><option value="2">2</option></select></div>`, () => {});
    await tick();
    expect(handler).not.toHaveBeenCalled();
    expect(container.querySelector('select')!.value).toBe('2');
    container.remove();
  });
});
