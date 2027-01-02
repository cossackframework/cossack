import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { html, renderToString, render } from './cossack-html';
import { repeat, key, preventDefault, join } from './directives';

describe('Directives', () => {
  it('repeat renders items', () => {
    const items = [
      { id: 1, text: 'A' },
      { id: 2, text: 'B' },
    ];
    const template = html`<ul>
      ${repeat(
        items,
        (i) => i.id,
        (i) => html`<li>${i.text}</li>`,
      )}
    </ul>`;
    expect(renderToString(template).trim()).toBe('<ul>\n      <li>A</li><li>B</li>\n    </ul>');
  });

  it('repeat preserves readonly array element types in both overloads', () => {
    interface OutreachRecord {
      id: number;
      dwelling: 'house' | 'apartment';
    }
    const dwellingLabels: Record<OutreachRecord['dwelling'], string> = {
      house: 'House',
      apartment: 'Apartment',
    };
    const records: readonly OutreachRecord[] = [
      { id: 1, dwelling: 'house' },
    ];

    repeat(
      records,
      (record) => {
        expectTypeOf(record).toEqualTypeOf<OutreachRecord>();
        return record.id;
      },
      (record) => dwellingLabels[record.dwelling],
    );
    repeat(records, (record) => {
      expectTypeOf(record).toEqualTypeOf<OutreachRecord>();
      return dwellingLabels[record.dwelling];
    });
  });

  it('ref callback is called', () => {
    const container = document.createElement('div');
    const spy = vi.fn();

    const template = html`<div ref="${spy}"></div>`;
    render(template, container);

    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls[0][0]).toBeInstanceOf(HTMLDivElement);
  });

  it('repeat handles keyed updates (simulated)', () => {
    const items = [{ id: 1, text: 'A' }];
    const template1 = html`${repeat(
      items,
      (i) => i.id,
      (i) => i.text,
    )}`;

    const container = document.createElement('div');
    render(template1, container);
    expect(container.textContent).toBe('A');

    const items2 = [
      { id: 2, text: 'B' },
      { id: 1, text: 'A-Upd' },
    ];
    const template2 = html`${repeat(
      items2,
      (i) => i.id,
      (i) => i.text,
    )}`;
    render(template2, container);
    expect(container.textContent).toBe('BA-Upd');
  });

  it('key is transparent in SSR', () => {
    const template = html`<div>${key('x', html`<b>hi</b>`)}</div>`;
    expect(renderToString(template).trim()).toBe('<div><b>hi</b></div>');
  });

  it('key rebuilds subtree when key changes', () => {
    const container = document.createElement('div');
    const tpl = (k: string) => html`<div>${key(k, html`<span class="marker">child</span>`)}</div>`;

    render(tpl('a'), container);
    const first = container.querySelector('.marker');
    expect(first).toBeInstanceOf(HTMLSpanElement);

    render(tpl('a'), container);
    expect(container.querySelector('.marker')).toBe(first);

    render(tpl('b'), container);
    const rebuilt = container.querySelector('.marker');
    expect(rebuilt).not.toBe(first);
    expect(container.textContent).toContain('child');
  });

  it('key handles undefined keys without infinite rebuild', () => {
    const container = document.createElement('div');
    const tpl = () => html`<div>${key(undefined, html`<span class="m">x</span>`)}</div>`;

    render(tpl(), container);
    const first = container.querySelector('.m');
    render(tpl(), container);
    expect(container.querySelector('.m')).toBe(first);
  });
});

describe('join', () => {
  it('interleaves a static separator', () => {
    expect(join(['a', 'b', 'c'], (s) => s, ', ')).toEqual(['a', ', ', 'b', ', ', 'c']);
  });

  it('does not add a separator after the last item', () => {
    expect(join(['a'], (s) => s, ',')).toEqual(['a']);
    expect(join([], (s) => s, ',')).toEqual([]);
  });

  it('supports a separator function (receives the preceding item index)', () => {
    const spy = vi.fn((_index: number) => '|');
    join(['a', 'b'], (s) => s, spy);
    expect(spy.mock.calls[0][0]).toBe(0);
  });

  it('renders a separator template between items', () => {
    const tpl = () =>
      html`<ul>${join(['a', 'b'], (c) => html`<li>${c}</li>`, () => html`<li class="sep">•</li>`)}</ul>`;
    const out = renderToString(tpl()).trim();
    expect(out).toBe('<ul><li>a</li><li class="sep">•</li><li>b</li></ul>');
  });
});

describe('preventDefault directive', () => {
  it('is transparent in SSR (event attr is stripped)', () => {
    const handler = vi.fn();
    const template = html`<form @submit="${preventDefault(handler)}"></form>`;
    expect(renderToString(template).trim()).toBe('<form></form>');
  });

  it('prevents the default and invokes the wrapped handler', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handler = vi.fn();

    render(
      html`<form @submit="${preventDefault(handler)}"><button type="submit"></button></form>`,
      container,
    );
    const form = container.querySelector('form')!;
    const event = new SubmitEvent('submit', { bubbles: true, cancelable: true });
    const dispatched = form.dispatchEvent(event);

    expect(dispatched).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0]).toBe(event);

    document.body.removeChild(container);
  });

  it('disables native validation by default (sets novalidate on the form)', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handler = vi.fn();

    render(
      html`<form @submit="${preventDefault(handler)}"></form>`,
      container,
    );
    const form = container.querySelector('form')!;
    expect(form.hasAttribute('novalidate')).toBe(true);

    document.body.removeChild(container);
  });

  it('restores native validation with { novalidate: false }', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handler = vi.fn();

    render(
      html`<form @submit="${preventDefault(handler, { novalidate: false })}"></form>`,
      container,
    );
    const form = container.querySelector('form')!;
    expect(form.hasAttribute('novalidate')).toBe(false);

    const event = new SubmitEvent('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);

    document.body.removeChild(container);
  });

  it('removes novalidate on re-render when switching to { novalidate: false }', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handler = vi.fn();
    const query = () => container.querySelector('form')!;

    render(html`<form @submit="${preventDefault(handler)}"></form>`, container);
    expect(query().hasAttribute('novalidate')).toBe(true);

    render(html`<form @submit="${preventDefault(handler, { novalidate: false })}"></form>`, container);
    expect(query().hasAttribute('novalidate')).toBe(false);

    render(html`<form @submit="${preventDefault(handler)}"></form>`, container);
    expect(query().hasAttribute('novalidate')).toBe(true);

    document.body.removeChild(container);
  });

  it('works on a child element (novalidate targets the ancestor form)', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handler = vi.fn();

    render(
      html`<form>
        <button type="submit" @click="${preventDefault(handler)}">go</button>
      </form>`,
      container,
    );
    const form = container.querySelector('form')!;
    const button = container.querySelector('button')!;
    expect(form.hasAttribute('novalidate')).toBe(true);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    button.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);

    document.body.removeChild(container);
  });

  it('unwraps correctly when used via a spread binding', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handler = vi.fn();

    render(
      html`<form ...=${{ '@submit': preventDefault(handler) }}></form>`,
      container,
    );
    const form = container.querySelector('form')!;
    expect(form.hasAttribute('novalidate')).toBe(true);

    const event = new SubmitEvent('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);

    document.body.removeChild(container);
  });
});
