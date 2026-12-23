import { describe, expect, it, vi } from 'vitest';
import { CossackElement } from './cossack-element';
import { html, render } from './cossack-html';

class Counter extends CossackElement {
  static properties = { count: {}, double: {} };
  declare count: number;
  declare double: number;
  forever = false;
  updated(changed: Map<string, unknown>) {
    if (changed.has('count')) this.double = this.count * 2;
    if (this.forever) this.double++;
  }
  render() { return html`${this.count}/${this.double}`; }
}

describe('updates in updated()', () => {
  it('renders again, and updateComplete waits for it', async () => {
    const element = new Counter();
    const seen: unknown[] = [];
    element.addRenderListener(() => { seen.push([element.count, element.double]); });
    element.count = 2;
    await element.updateComplete;
    expect(seen).toEqual([[2, undefined], [2, 4]]);
    element.count = 3;
    await element.updateComplete;
    expect(seen.slice(2)).toEqual([[3, 4], [3, 6]]);
  });

  it('stops when every render changes a property', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const element = new Counter();
    element.forever = true;
    element.count = 1;
    await element.updateComplete;
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('.checked in a spread', () => {
  it('keeps the tick of the user when an unrelated value changes', () => {
    const container = document.createElement('div');
    const view = (text: string, checked: boolean) => html`<p>${text}</p><input type="checkbox" ...=${{ '.checked': checked }}>`;
    render(view('a', false), container);
    const box = container.querySelector('input')!;
    box.checked = true;
    render(view('b', false), container);
    expect(box.checked).toBe(true);
    render(view('b', true), container);
    render(view('b', false), container);
    expect(box.checked).toBe(false);
  });
});
