import { describe, it, expect } from 'vitest';
import { html, render, nothing } from './cossack-html';
import { live, bind } from './directives';

describe('live directive (client-side)', () => {
  it('plain .value preserves a user edit on re-render with the same bound value', () => {
    const container = document.createElement('div');
    const tpl = (v: string) => html`<input .value=${v} />`;

    render(tpl('initial'), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('initial');

    input.value = 'user-typed';

    render(tpl('initial'), container);
    expect(input.value).toBe('user-typed');
  });

  it('plain .value DOES update when the bound value changes', () => {
    const container = document.createElement('div');
    const tpl = (v: string) => html`<input .value=${v} />`;

    render(tpl('a'), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('a');

    render(tpl('b'), container);
    expect(input.value).toBe('b');
  });

  it('plain select .value preserves a manual selection on an unrelated re-render', () => {
    const container = document.createElement('div');
    const tpl = (value: string, label: string) => html`<label>${label}<select .value=${value}>
      <option value="a">A</option>
      <option value="b">B</option>
    </select></label>`;

    render(tpl('a', 'first'), container);
    const select = container.querySelector('select')!;
    select.value = 'b';

    render(tpl('a', 'updated'), container);
    expect(select.value).toBe('b');
  });

  it('live(.value) forces the DOM back to the bound value, overwriting a user edit', () => {
    const container = document.createElement('div');
    const tpl = (v: string) => html`<input .value=${live(v)} />`;

    render(tpl('initial'), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('initial');

    input.value = 'user-typed';

    render(tpl('initial'), container);
    expect(input.value).toBe('initial');
  });

  it('live(.value) updates when the bound value changes', () => {
    const container = document.createElement('div');
    const tpl = (v: string) => html`<input .value=${live(v)} />`;

    render(tpl('a'), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('a');

    render(tpl('b'), container);
    expect(input.value).toBe('b');
  });

  it('live(.value) does NOT write when the DOM already matches the bound value', () => {
    const container = document.createElement('div');
    const tpl = (v: string) => html`<input .value=${live(v)} />`;

    render(tpl('synced'), container);
    const input = container.querySelector('input')!;
    expect(input.value).toBe('synced');

    let writeCount = 0;
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    Object.defineProperty(input, 'value', {
      get: desc.get!,
      set(v) {
        writeCount++;
        desc.set!.call(this, v);
      },
      configurable: true,
    });

    render(tpl('synced'), container);
    expect(writeCount).toBe(0);
    expect(input.value).toBe('synced');
  });

  it('plain .value on a textarea preserves a user edit', () => {
    const container = document.createElement('div');
    const tpl = (v: string) => html`<textarea .value=${v}></textarea>`;

    render(tpl('hello'), container);
    const ta = container.querySelector('textarea')!;
    expect(ta.value).toBe('hello');

    ta.value = 'edited';
    render(tpl('hello'), container);
    expect(ta.value).toBe('edited');
  });

  it('plain .checked preserves a user toggle on re-render with the same bound value', () => {
    const container = document.createElement('div');
    const tpl = (v: boolean) => html`<input type="checkbox" .checked=${v} />`;

    render(tpl(false), container);
    const input = container.querySelector('input')!;
    expect(input.checked).toBe(false);

    input.checked = true;

    render(tpl(false), container);
    expect(input.checked).toBe(true);
  });

  it('live(.checked) forces the DOM back to the bound value', () => {
    const container = document.createElement('div');
    const tpl = (v: boolean) => html`<input type="checkbox" .checked=${live(v)} />`;

    render(tpl(false), container);
    const input = container.querySelector('input')!;
    expect(input.checked).toBe(false);

    input.checked = true;

    render(tpl(false), container);
    expect(input.checked).toBe(false);
  });

  it('live(.checked) updates when the bound value changes', () => {
    const container = document.createElement('div');
    const tpl = (v: boolean) => html`<input type="checkbox" .checked=${live(v)} />`;

    render(tpl(false), container);
    const input = container.querySelector('input')!;
    expect(input.checked).toBe(false);

    render(tpl(true), container);
    expect(input.checked).toBe(true);
  });

  it('plain non-form property binding always assigns when the value changes', () => {
    const container = document.createElement('div');
    const tpl = (v: string) => html`<div .title=${v}></div>`;

    render(tpl('a'), container);
    const div = container.querySelector('div')!;
    expect(div.title).toBe('a');

    render(tpl('b'), container);
    expect(div.title).toBe('b');
  });
});

for (const spread of [false, true]) {
  describe(`${spread ? 'spread' : 'direct'} select value with dynamic options`, () => {
    const template = (value: unknown, values = ['a', 'b']) => {
      const options = values.map(v => html`<option value=${v}>${v}</option>`);
      return spread
        ? html`<select ...=${{ '.value': value }}>${options}</select>`
        : html`<select .value=${value}>${options}</select>`;
    };

    for (const controlled of [false, true]) {
      it(`applies ${controlled ? 'live' : 'plain'} values after options commit`, async () => {
        const container = document.createElement('div');
        render(template(controlled ? live('b') : 'b'), container);
        await Promise.resolve();
        expect(container.querySelector('select')!.value).toBe('b');
      });
    }

    it('preserves a manual choice on an unrelated plain rerender', async () => {
      const container = document.createElement('div');
      render(template('b'), container);
      await Promise.resolve();
      const select = container.querySelector('select')!;
      select.value = 'a';
      render(template('b'), container);
      await Promise.resolve();
      expect(select.value).toBe('a');
    });

    it('keeps the newest value across synchronous rerenders', async () => {
      const container = document.createElement('div');
      render(template('a'), container);
      render(template('b'), container);
      render(template('b'), container);
      await Promise.resolve();
      expect(container.querySelector('select')!.value).toBe('b');
    });

    it('cancels a queued write when the property is cleared', async () => {
      const container = document.createElement('div');
      render(template(live('b')), container);
      render(template(nothing), container);
      const select = container.querySelector('select')!;
      select.value = 'a';
      await Promise.resolve();
      expect(select.value).toBe('a');
    });

    it('transfers pending ownership to and from bind()', async () => {
      const container = document.createElement('div');
      const model = { choice: 'a' };
      render(template(live('b')), container);
      render(template(bind(model, 'choice')), container);
      await Promise.resolve();
      const select = container.querySelector('select')!;
      expect(select.value).toBe('a');
      render(template(bind(model, 'choice')), container);
      render(template('b'), container);
      await Promise.resolve();
      expect(select.value).toBe('b');
      select.value = 'b';
      select.dispatchEvent(new Event('change'));
      expect(model.choice).toBe('a');
    });

    it('restores live selection when option children replace the selected value', async () => {
      const container = document.createElement('div');
      render(template(live('b')), container);
      await Promise.resolve();
      render(template(live('b'), ['b', 'a']), container);
      await Promise.resolve();
      expect(container.querySelector('select')!.value).toBe('b');
    });
  });
}


it('cancels a pending spread select value when the key is removed', async () => {
  const container = document.createElement('div');
  const template = (props: Record<string, unknown>) => html`<select ...=${props}>
    ${['a', 'b'].map(value => html`<option value=${value}>${value}</option>`)}
  </select>`;
  render(template({ '.value': live('b') }), container);
  render(template({}), container);
  const select = container.querySelector('select')!;
  select.value = 'a';
  await Promise.resolve();
  expect(select.value).toBe('a');
});


for (const textarea of [false, true]) {
  it(`preserves a manual ${textarea ? 'textarea' : 'input'} edit through plain spread rerenders`, () => {
    const container = document.createElement('div');
    const template = (value: unknown) => textarea ? html`<textarea ...=${{'.value':value}}></textarea>` : html`<input ...=${{'.value':value}}>`;
    render(template('initial'), container);
    const control = container.querySelector('input,textarea') as HTMLInputElement | HTMLTextAreaElement;
    control.value = 'user edit';
    render(template('initial'), container);
    expect(control.value).toBe('user edit');
    render(template(live('initial')), container);
    expect(control.value).toBe('initial');
    render(template('updated'), container);
    expect(control.value).toBe('updated');
  });
}


it('normalizes a null plain value before dirty checking', () => {
  const container = document.createElement('div');
  const template = () => html`<textarea .value=${null}></textarea>`;
  render(template(), container);
  const control = container.querySelector('textarea')!;
  expect(control.value).toBe('');
  control.value = 'user edit';
  render(template(), container);
  expect(control.value).toBe('user edit');
});
