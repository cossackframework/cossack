import { describe, it, expect, vi, beforeEach } from 'vitest';

const pass = vi.hoisted(() => ({ sources: [] as string[] }));
vi.mock('./ssr-form-values', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ssr-form-values')>();
  return { serializeFormValues: (source: string) => { pass.sources.push(source); return actual.serializeFormValues(source); } };
});

import { html, renderToString, component } from './cossack-html';
import { CossackElement } from './cossack-element';
import { bind } from './directives';

class Field extends CossackElement<{ value: string }> {
  render() { return html`<label><input .value=${this.props.value}></label>`; }
}
class Notes extends CossackElement<{ value: string }> {
  render() { return html`<textarea .value=${this.props.value}></textarea>`; }
}
class Choice extends CossackElement<{ value: string }> {
  render() { return html`<select .value=${this.props.value}><option>a</option><option>b</option></select>`; }
}
class SpreadInput extends CossackElement<Record<string, unknown>> {
  render() { return html`<input class="x" ...=${this.props}>`; }
}

beforeEach(() => { pass.sources = []; });

describe('SSR form value serialization', () => {
  it('reads only the templates that hold such a field, not the page around them', () => {
    const values = ['a', 'b', 'c', 'd', 'e'];
    const out = renderToString(html`<form>${values.map((value) => component(Notes, { value } as any))}${component(Choice, { value: 'b' } as any)}<p>${html`<textarea .value=${'f'}></textarea>`}</p></form>`);
    expect(pass.sources).toHaveLength(7);
    for (const source of pass.sources) expect(source).toMatch(/^<(textarea|select)/);
    for (const value of [...values, 'f']) expect(out).toContain(`<textarea >${value}</textarea>`);
    expect(out).toContain('<option selected>b</option>');
    expect(out).not.toContain('.value');
  });

  it('does the same for hydratable output', () => {
    const out = renderToString(html`<div>${component(Notes, { value: 'x' } as any)}${component(Notes, { value: 'y' } as any)}</div>`, { hydrate: true });
    expect(pass.sources).toHaveLength(2);
    expect(out).toContain("<textarea >x</textarea>");
  });

  it('writes input values directly', () => {
    const owner = { name: 'Ada' };
    const out = renderToString(html`<form>${['a', 'b'].map((value) => component(Field, { value } as any))}
      ${component(SpreadInput, { ".value": bind(owner, "name") } as any)}</form>`, { hydrate: true });
    expect(pass.sources).toEqual([]);
    expect(out).toContain('<input value="a">');
    expect(out).toContain('<input value="b">');
    expect(out).toContain('<input class="x" value="Ada">');
    expect(out).not.toContain('.value');
  });

  it('replaces a static default value', () => {
    const out = renderToString(html`<input value="default" .value=${'live'}>`);
    expect(pass.sources).toHaveLength(1);
    expect(out).toBe('<input  value="live">');
  });
});
