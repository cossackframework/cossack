import { describe, it, expect, vi } from 'vitest';
import { html, render, renderToString } from './cossack-html';
import { bind } from './directives';

describe('bind directive (two-way)', () => {
  it('renders the current field value into .value', () => {
    const container = document.createElement('div');
    const component = { email: 'a@b.com' };
    const tpl = () => html`<input .value=${bind(component, 'email')} />`;

    render(tpl(), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('a@b.com');
    expect(input.hasAttribute('.value')).toBe(false);
    expect(input.hasAttribute('value')).toBe(false);
  });

  it('writes user input back to the field (input event)', () => {
    const container = document.createElement('div');
    const component = { email: '' };
    const tpl = () => html`<input .value=${bind(component, 'email')} />`;

    render(tpl(), container);
    const input = container.querySelector('input')!;
    input.value = 'typed@example.com';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    expect(component.email).toBe('typed@example.com');
  });

  it('uses the change event for a checkbox and writes .checked back', () => {
    const container = document.createElement('div');
    const component = { active: false };
    const tpl = () => html`<input type="checkbox" .checked=${bind(component, 'active')} />`;

    render(tpl(), container);
    const input = container.querySelector('input')!;
    expect(input.checked).toBe(false);

    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));

    expect(component.active).toBe(true);
  });

  it('uses the change event for a select and writes .value back', () => {
    const container = document.createElement('div');
    const component = { color: '' };
    const tpl = () => html`<select .value=${bind(component, 'color')}>
      <option value="red">Red</option>
      <option value="blue">Blue</option>
    </select>`;

    render(tpl(), container);
    const select = container.querySelector('select')!;
    select.value = 'blue';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    expect(component.color).toBe('blue');
  });

  it('re-applies a bound select value after dynamic options are committed', async () => {
    const container = document.createElement('div');
    const component = { color: 'blue' };
    const options = html`<option value="red">Red</option><option value="blue">Blue</option>`;
    const tpl = () => html`<select .value=${bind(component, 'color')}>${options}</select>`;

    render(tpl(), container);
    await Promise.resolve();

    expect(container.querySelector('select')!.value).toBe('blue');
  });

  it('re-applies a spread-bound select value after dynamic options are committed', async () => {
    const container = document.createElement('div');
    const component = { color: 'blue' };
    const options = html`<option value="red">Red</option><option value="blue">Blue</option>`;
    const tpl = () => html`<select ...=${{ '.value': bind(component, 'color') }}>${options}</select>`;

    render(tpl(), container);
    await Promise.resolve();

    expect(container.querySelector('select')!.value).toBe('blue');
  });

  it('updates the DOM when the field changes (render direction)', () => {
    const container = document.createElement('div');
    const component = { email: 'one@example.com' };
    const tpl = () => html`<input .value=${bind(component, 'email')} />`;

    render(tpl(), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('one@example.com');

    component.email = 'two@example.com';
    render(tpl(), container);
    expect(input.value).toBe('two@example.com');
  });

  it('does NOT clobber a user edit when the field is unchanged', () => {
    const container = document.createElement('div');
    const component = { email: 'initial@example.com' };
    const tpl = () => html`<input .value=${bind(component, 'email')} />`;

    render(tpl(), container);
    const input = container.querySelector('input')!;
    input.value = 'mid-edit@example.com';
    render(tpl(), container);
    expect(input.value).toBe('mid-edit@example.com');
  });

  it('does not clobber a user edit when the field is null/undefined (stable empty string)', () => {
    const container = document.createElement('div');
    const component: { email: string | null } = { email: null };
    const tpl = () => html`<input .value=${bind(component, 'email')} />`;

    render(tpl(), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('');

    input.value = 'mid-edit';
    render(tpl(), container);
    expect(input.value).toBe('mid-edit');

    component.email = undefined as unknown as null;
    render(tpl(), container);
    expect(input.value).toBe('mid-edit');
  });

  it('reads writeback from the bound element, not a bubbled child (currentTarget)', () => {
    class InputHost extends HTMLElement {
      constructor() {
        super();
        const root = this.attachShadow({ mode: 'open' });
        const inner = document.createElement('input');
        inner.type = 'text';
        root.appendChild(inner);
      }
    }
    if (!customElements.get('bind-input-host')) {
      customElements.define('bind-input-host', InputHost);
    }

    const container = document.createElement('div');
    const component = { value: 'initial' };
    const tpl = () => html`<bind-input-host .value=${bind(component, 'value')}></bind-input-host>`;
    render(tpl(), container);
    const host = container.querySelector('bind-input-host') as any;
    expect(host.value).toBe('initial');

    host.value = 'host-value';
    const inner = host.shadowRoot.querySelector('input') as any;
    inner.value = 'inner-value';
    const bubbled = new Event('input', { bubbles: true, composed: true });
    Object.defineProperty(bubbled, 'target', { value: inner });
    host.dispatchEvent(bubbled);

    expect(component.value).toBe('host-value');
  });

  it('does not attach duplicate listeners across re-renders', () => {
    const container = document.createElement('div');
    const component = { email: '' };
    const tpl = () => html`<input .value=${bind(component, 'email')} />`;

    render(tpl(), container);
    render(tpl(), container);
    render(tpl(), container);
    const input = container.querySelector('input')!;

    const spy = vi.fn();
    let writeCount = 0;
    Object.defineProperty(component, 'email', {
      get() { return (this as any)._email; },
      set(v) { writeCount++; (this as any)._email = v; },
      configurable: true,
    });

    input.value = 'dup@test.com';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    spy();
    expect(writeCount).toBe(1);
  });

  it('SSR emits the current field value', () => {
    const component = { email: 'ssr@example.com' };
    const template = html`<input .value=${bind(component, 'email')}>`;
    expect(renderToString(template)).toBe('<input value="ssr@example.com">');
  });

  it('SSR handles null/undefined field gracefully', () => {
    const component = { email: undefined };
    const template = html`<input .value=${bind(component, 'email')}>`;
    expect(renderToString(template)).toBe('<input value="">');
  });

  it('SSR emits checked for a true checkbox field', () => {
    const component = { active: true };
    const template = html`<input type="checkbox" .checked=${bind(component, 'active')}>`;
    expect(renderToString(template)).toBe('<input type="checkbox" checked>');
  });

  it('detaches the writeback listener when the part switches from bind() to a plain value', () => {
    const container = document.createElement('div');
    const component = { email: 'a@b.c' };
    const tpl = (useBind: boolean) =>
      html`<input .value=${useBind ? bind(component, 'email') : 'static'}>`;

    render(tpl(true), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('a@b.c');

    render(tpl(false), container);
    const input2 = container.querySelector('input')!;
    expect(input2.value).toBe('static');

    input2.value = 'changed-by-user';
    input2.dispatchEvent(new Event('input'));
    expect(component.email).toBe('a@b.c');
  });

  it('recreates the listener when the bound component/field changes', () => {
    const container = document.createElement('div');
    const a = { x: 'from-a' };
    const b = { y: 'from-b' };

    const tpl = (target: { x?: string; y?: string } | typeof a | typeof b) =>
      html`<input .value=${'x' in target ? bind(target, 'x') : bind(target, 'y')}>`;

    render(tpl(a), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('from-a');

    render(tpl(b), container);
    const input2 = container.querySelector('input')!;
    expect(input2.value).toBe('from-b');

    input2.value = 'edited';
    input2.dispatchEvent(new Event('input'));
    expect(b.y).toBe('edited');
    expect(a.x).toBe('from-a');
  });
});
