// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { component, html } from '@cossackframework/core';
import { render } from '@cossackframework/renderer';
import { Input, Textarea } from '@cossackframework/ui';
import { keepCaret } from '../src/cms/collab/caret';

afterEach(() => document.body.replaceChildren());

const settled = () => new Promise(resolve => setTimeout(resolve));

const views = {
    'a plain textarea': (value: string) => html`<textarea .value=${value}></textarea>`,
    'a Textarea': (value: string) => component(Textarea, { '.value': value }),
    'an Input': (value: string) => component(Input, { '.value': value }),
};

it.each(Object.entries(views))('keeps the selection in %s when another person changes the text', async (_name, view) => {
    const host = document.createElement('div');
    document.body.append(host);
    render(view('one two three'), host);
    await settled();
    const element = host.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')!;
    element.focus();
    const change = async (value: string) => { keepCaret(); render(view(value), host); await settled(); return [element.value, element.selectionStart, element.selectionEnd]; };

    element.setSelectionRange(5, 5);
    expect(await change('one two three!')).toEqual(['one two three!', 5, 5]);
    expect(await change('My one two three!')).toEqual(['My one two three!', 8, 8]);
    expect(await change('one two three!')).toEqual(['one two three!', 5, 5]);
    element.setSelectionRange(4, 7);
    expect(await change('zero one two three!')).toEqual(['zero one two three!', 9, 12]);
});
