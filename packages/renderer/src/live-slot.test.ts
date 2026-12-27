import { expect, it, vi } from 'vitest';
import { html, render } from './cossack-html';
import { LiveSlot } from './directives';

it('changes its own place without a render of the template around it', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const around = vi.fn(() => 'around');
    const page = (count: number) => html`<p>${count}</p>`;
    const slot = new LiveSlot(page(1));
    const frame = () => html`<main title=${around()}>${slot}</main>`;
    render(frame(), container);
    const paragraph = container.querySelector('p')!;

    expect(slot.update(page(2))).toBe(true);
    expect(paragraph.textContent).toBe('2');
    expect(around).toHaveBeenCalledTimes(1);

    render(frame(), container);
    expect(container.querySelector('p')).toBe(paragraph);
    expect(paragraph.textContent).toBe('2');

    render(html`<main title="other">${html`<b>other</b>`}</main>`, container);
    expect(slot.update(page(3))).toBe(false);
    expect(container.textContent).toBe('other');
});
