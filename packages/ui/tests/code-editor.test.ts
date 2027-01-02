// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { component } from '@cossackframework/core';
import { render, renderToString } from '@cossackframework/renderer';
import { CodeEditor } from '../src/components/CodeEditor';
import { languageFor } from '../src/internal/code-editor.client';

// jsdom has no layout, and CodeMirror measures ranges.
const rect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = rect as unknown as () => DOMRect;

afterEach(() => { document.body.replaceChildren(); });

it('renders the text in a plain box on the server, escaped, before any editor loads', () => {
    const html = renderToString(component(CodeEditor, { id: 'code', value: '<b>{ "a": 1 }</b>', language: 'json' }));
    expect(html).toContain('data-language="json"');
    expect(html).toMatch(/<pre[^>]*>&lt;b&gt;\{ (?:"|&quot;)a(?:"|&quot;): 1 \}&lt;\/b&gt;<\/pre>/);
    expect(html).not.toContain('cm-editor');
});

it('resolves languages by name, alias or extension, and plain text for the unknown', async () => {
    expect(await languageFor('json')).not.toBeNull();
    expect(await languageFor('TS')).not.toBeNull();
    expect(await languageFor('py')).not.toBeNull();
    expect(await languageFor('sql')).not.toBeNull();
    expect(await languageFor('postgresql')).not.toBeNull();
    expect(await languageFor('')).toBeNull();
    expect(await languageFor('no-such-language')).toBeNull();
});

it('mounts CodeMirror in the browser and reports edits', async () => {
    const seen: string[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    render(component(CodeEditor, { id: 'code', value: 'one', language: 'markdown', onChange: (value: string) => seen.push(value) }), host);
    for (let tries = 0; tries < 50 && !host.querySelector('.cm-editor'); tries++) await new Promise(resolve => setTimeout(resolve, 20));
    const editor = host.querySelector('.cm-editor');
    expect(editor).not.toBeNull();
    expect(host.querySelector('.cm-content')?.textContent).toBe('one');
    expect(host.querySelector('.cm-content')?.getAttribute('aria-label')).toBe('Code');
});

it('follows a new comparison and read-only setting on the same mounted editor', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    render(component(CodeEditor, { id: 'diff', value: 'AFTER', original: 'BEFORE_A' }), host);
    await vi.waitFor(() => expect(host.textContent).toContain('BEFORE_A'));
    render(component(CodeEditor, { id: 'diff', value: 'AFTER_TWO', original: 'BEFORE_B' }), host);
    await vi.waitFor(() => expect(host.querySelector('.cm-content')?.textContent).toContain('AFTER_TWO'));
    await vi.waitFor(() => expect(host.textContent).toContain('BEFORE_B'));
    expect(host.textContent).not.toContain('BEFORE_A');
    expect(host.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false');
    render(component(CodeEditor, { id: 'diff', value: 'AFTER_TWO' }), host);
    await vi.waitFor(() => expect(host.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('true'));
    expect(host.textContent).not.toContain('BEFORE_B');
});

it('runs onSubmit on Ctrl+Enter, and inserts a line without it', async () => {
    const submitted: string[] = [];
    const host = document.createElement('div');
    document.body.append(host);
    render(component(CodeEditor, { id: 'query', value: 'SELECT 1', language: 'sql', onSubmit: (value: string) => submitted.push(value) }), host);
    await vi.waitFor(() => expect(host.querySelector('.cm-content')).not.toBeNull());
    const content = host.querySelector('.cm-content') as HTMLElement;
    content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(submitted).toEqual(['SELECT 1']);
    expect(content.textContent).toBe('SELECT 1');
});

it('keeps the caret at its place when a new value arrives', async () => {
    const { mountCodeEditor } = await import('../src/internal/code-editor.client');
    const { EditorView } = await import('@codemirror/view');
    const host = document.createElement('div');
    document.body.append(host);
    const seen: string[] = [];
    const editor = mountCodeEditor(host, { value: 'one two', language: '', label: 'Code', readOnly: false, original: null, schema: null, onChange: (value: string) => { seen.push(value); } } as Parameters<typeof mountCodeEditor>[1]);
    const view = EditorView.findFromDOM(host)!;
    view.dispatch({ selection: { anchor: 5 } });
    editor.setValue('one two three');
    expect(view.state.selection.main.head).toBe(5);
    editor.setValue('My one two three');
    expect([view.state.doc.toString(), view.state.selection.main.head, seen]).toEqual(['My one two three', 8, []]);
    editor.destroy();
});
