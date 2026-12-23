import { describe, it, expect, vi } from 'vitest';
import { html, renderToString, render } from './cossack-html';
import { guard } from './directives';

describe('guard directive', () => {
  it('SSR always evaluates the factory once', () => {
    const factory = vi.fn(() => html`<b>rendered</b>`);
    const template = html`<div>${guard([1, 2], factory)}</div>`;
    expect(renderToString(template).trim()).toBe('<div><b>rendered</b></div>');
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('SSR renders the factory result value', () => {
    expect(renderToString(html`<div>${guard(0, () => 'hello')}</div>`).trim()).toBe(
      '<div>hello</div>',
    );
  });

  it('skips the factory when deps are unchanged on re-render (client)', () => {
    const container = document.createElement('div');
    const factory = vi.fn(() => html`<span class="m">v1</span>`);
    const tpl = () => html`<div>${guard('same', factory)}</div>`;

    render(tpl(), container);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('v1');

    render(tpl(), container);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('re-evaluates the factory when a single dep changes', () => {
    const container = document.createElement('div');
    const factory = vi.fn((n: number) => html`<span class="m">${n}</span>`);
    const tpl = (n: number) => html`<div>${guard(n, () => factory(n))}</div>`;

    render(tpl(1), container);
    expect(factory).toHaveBeenCalledTimes(1);

    render(tpl(2), container);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('2');

    render(tpl(2), container);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('re-evaluates when an array dep element changes', () => {
    const container = document.createElement('div');
    const factory = vi.fn(() => html`<span>x</span>`);
    const tpl = (a: number, b: number) => html`<div>${guard([a, b], factory)}</div>`;

    render(tpl(1, 2), container);
    render(tpl(1, 2), container);
    expect(factory).toHaveBeenCalledTimes(1);

    render(tpl(1, 3), container);
    expect(factory).toHaveBeenCalledTimes(2);

    render(tpl(9, 3), container);
    expect(factory).toHaveBeenCalledTimes(3);
  });

  it('re-evaluates when the array length changes even if the prefix matches', () => {
    const container = document.createElement('div');
    const factory = vi.fn(() => html`<span>x</span>`);
    const tpl = (deps: unknown) => html`<div>${guard(deps, factory)}</div>`;

    render(tpl([1, 2]), container);
    render(tpl([1, 2, 3]), container);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('preserves DOM node identity when deps are unchanged (in-place update)', () => {
    const container = document.createElement('div');
    const tpl = (label: string) =>
      html`<div>${guard('k', () => html`<span class="m">${label}</span>`)}</div>`;

    render(tpl('a'), container);
    const first = container.querySelector('.m');
    expect(first).toBeInstanceOf(HTMLSpanElement);

    render(tpl('a'), container);
    expect(container.querySelector('.m')).toBe(first);
  });

  it('treats array and non-array deps with the same single element as equal', () => {
    const container = document.createElement('div');
    const factory = vi.fn(() => html`<span>x</span>`);
    const tpl = (deps: unknown) => html`<div>${guard(deps, factory)}</div>`;

    render(tpl(1), container);
    render(tpl([1]), container);
    expect(factory).toHaveBeenCalledTimes(1);

    render(tpl([2]), container);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('detects in-place mutation of a deps array (regression)', () => {
    const container = document.createElement('div');
    const factory = vi.fn(() => html`<span>x</span>`);
    const deps = [1, 2];
    const tpl = () => html`<div>${guard(deps, factory)}</div>`;

    render(tpl(), container);
    expect(factory).toHaveBeenCalledTimes(1);

    deps[1] = 99;
    render(tpl(), container);
    expect(factory).toHaveBeenCalledTimes(2);

    render(tpl(), container);
    expect(factory).toHaveBeenCalledTimes(2);
  });
});
