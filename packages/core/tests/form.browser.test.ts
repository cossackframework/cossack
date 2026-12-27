// @vitest-environment happy-dom
import 'reflect-metadata';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { html, render } from '@cossackframework/renderer';
import { z } from 'zod';
import * as v from 'valibot';
import { Server } from '../src/shared/decorators';
import { ActionValidationError, ClientVisibleError } from '../src/shared/errors';
import { adoptForms, captureForms, createForm, hydrateForms, type FormOptions } from '../src/shared/form';
import { input } from '../src/shared/input-schema';
import { RpcError } from '../src/shared/rpc-stream';

const schema = input.object({
  name: input.string({ required: true }),
  profile: input.object({ age: input.number({ coerce: true, min: 18 }) }),
  enabled: input.boolean(),
  tags: input.array(input.string()),
  items: input.array(input.object({ name: input.string({ required: true }) })),
  attachment: input.file().optional(),
});
type Raw = Parameters<typeof makeForm>[0];
const start = () => ({ name: 'Ada', profile: { age: '21' as string | number }, enabled: false, tags: ['one'], items: [{ name: 'One' }], attachment: undefined as File | undefined });
function makeForm(values: ReturnType<typeof start> = start(), options: Partial<FormOptions<typeof schema, unknown>> = {}) {
  const owner = { requestUpdate: vi.fn() };
  const action = vi.fn(async (_data: unknown): Promise<unknown> => 'saved');
  return { owner, action, form: createForm(owner, schema, { values, action, ...options }) };
}
const event = (control: unknown) => ({ currentTarget: control }) as never;
const type = (value: string) => event(Object.assign(document.createElement('input'), { value }));
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

describe('values and fields', () => {
  it('types the paths, the values and the data of the action', () => {
    const { form } = makeForm();
    expectTypeOf(form.values.profile.age).toEqualTypeOf<string | number>();
    expectTypeOf(form.field('tags').value).toEqualTypeOf<string[]>();
    expectTypeOf(form.field('items.0.name').value).toEqualTypeOf<string>();
    if (false as boolean) {
      // @ts-expect-error There is no such field.
      form.field('profile.missing');
      // @ts-expect-error The name is text.
      form.setValue('name', false);
      createForm({}, schema, { values: start(), action: data => { expectTypeOf(data.profile.age).toEqualTypeOf<number>(); } });
      // @ts-expect-error The action takes other data than the schema gives.
      createForm({}, schema, { values: start(), action: (data: { other: string }) => data });
      // @ts-expect-error A field is missing.
      createForm({}, schema, { values: { name: '' }, action: () => {} });
    }
  });

  it('gives names, labels, errors and descriptions to the controls', () => {
    const { form } = makeForm();
    form.setError('items.0.name', 'Taken.');
    const item = form.field('items.0.name', { describedBy: 'help' });
    expect(item).toMatchObject({ id: 'form-items-0-name', name: 'items[0][name]', error: 'Taken.', label: { for: 'form-items-0-name' }, message: { id: 'form-items-0-name-error', role: 'alert' } });
    expect(item.input).toMatchObject({ '.value': 'One', 'aria-invalid': 'true', 'aria-describedby': 'help form-items-0-name-error' });
    expect(form.field('name').input).toMatchObject({ 'aria-invalid': undefined, 'aria-describedby': undefined });
    expect(form.field('enabled').input).toMatchObject({ type: 'checkbox', '.checked': false });
    expect(form.field('tags').input).toMatchObject({ name: 'tags[]', multiple: true });
    expect(form.field('tags', { option: 'one' }).input).toMatchObject({ type: 'checkbox', name: 'tags[]', value: 'one', id: 'form-tags-one', '.checked': true });
    expect(form.field('name', { option: 'Bob' }).input).toMatchObject({ type: 'radio', value: 'Bob', '.checked': false });
    expect(form.field('attachment', { kind: 'file' }).input).toMatchObject({ type: 'file', multiple: false });
    expect(form.attributes).toMatchObject({ id: 'form', method: 'post', enctype: 'multipart/form-data', novalidate: true, 'aria-busy': 'false' });
  });

  it('reads each kind of control', () => {
    const { form, owner } = makeForm();
    form.field('profile.age').input['@input']!(type('30'));
    form.field('enabled').input['@change']!(event(Object.assign(document.createElement('input'), { type: 'checkbox', checked: true })));
    const box = (checked: boolean) => event(Object.assign(document.createElement('input'), { type: 'checkbox', checked }));
    form.field('tags', { option: 'two' }).input['@change']!(box(true));
    form.field('tags', { option: 'one' }).input['@change']!(box(false));
    const file = new File(['x'], 'x.txt');
    const control = document.createElement('input'); control.type = 'file'; Object.defineProperty(control, 'files', { value: [file] });
    form.field('attachment', { kind: 'file' }).input['@change']!(event(control));
    expect(form.values).toMatchObject({ profile: { age: '30' }, enabled: true, tags: ['two'] });
    expect(form.values.attachment).toBe(file);
    const select = document.createElement('select'); select.multiple = true;
    select.innerHTML = '<option value="a" selected>A</option><option value="b" selected>B</option>';
    form.field('tags').input['@change']!(event(select));
    expect(form.values.tags).toEqual(['a', 'b']);
    expect(form.dirty).toBe(true);
    expect(owner.requestUpdate).toHaveBeenCalled();
  });

  it('refuses unsafe paths and IDs, and appends to a list at its end only', () => {
    const { form } = makeForm();
    for (const path of ['items.-1.name', 'items.01.name', 'items.999999.name', 'items.0.__proto__', 'items.3.name', 'constructor.x']) expect(() => form.setValue(path as never, 'x' as never)).toThrow();
    form.setValue('items.1.name', 'Two');
    expect(form.values.items).toEqual([{ name: 'One' }, { name: 'Two' }]);
    expect(() => makeForm(start(), { id: '1 bad' })).toThrow(/form ID/);
    expect(() => form.field('name', { id: 'a b' })).toThrow(/HTML IDs/);
    const owner = {};
    createForm(owner, schema, { values: start(), action: () => {} });
    expect(() => createForm(owner, schema, { values: start(), action: () => {} })).toThrow(/have the ID 'form'/);
    expect(() => createForm({}, {} as never, { values: {}, action: () => {} } as never)).toThrow(/needs a schema/);
    expect(() => createForm({}, schema, { values: start(), action: undefined as never })).toThrow(/needs an action/);
  });

  it('does not share its values with the caller', () => {
    const values = start();
    const { form } = makeForm(values);
    values.tags.push('changed'); form.values.tags.push('changed'); form.field('tags').value.push('changed');
    expect(form.values.tags).toEqual(['one']);
    expect(form.dirty).toBe(false);
  });
});

describe('checks while the user types', () => {
  it('checks a changed field when the user leaves it, and then on each input', async () => {
    const { form } = makeForm();
    const name = form.field('name');
    name.input['@blur'](event(null));
    await Promise.resolve();
    expect(form.errors).toEqual({});
    name.input['@input']!(type(''));
    form.setValue('profile.age', 'bad');
    expect(form.errors).toEqual({});
    name.input['@blur'](event(null));
    await vi.waitFor(() => expect(form.errors).toEqual({ name: 'This field is required' }));
    expect(form.field('name').touched).toBe(true);
    name.input['@input']!(type('Bob'));
    await vi.waitFor(() => expect(form.errors).toEqual({}));
  });

  it('checks a field that the user filled and emptied again', async () => {
    const { form } = makeForm({ ...start(), name: '' });
    const { input } = form.field('name');
    input['@input']!(type('B')); input['@input']!(type(''));
    input['@blur'](event(null));
    await vi.waitFor(() => expect(form.errors.name).toBeTruthy());
  });

  it('follows validateOn', async () => {
    const early = makeForm(start(), { validateOn: 'input' }).form;
    early.setValue('name', '');
    await vi.waitFor(() => expect(early.errors.name).toBeTruthy());
    const late = makeForm(start(), { validateOn: 'submit' }).form;
    late.setValue('name', '');
    late.field('name').input['@blur'](event(null));
    await new Promise(resolve => setTimeout(resolve));
    expect(late.errors).toEqual({});
    await late.submit();
    expect(late.errors.name).toBeTruthy();
  });

  it('keeps an error of the server until its field changes', async () => {
    const { form } = makeForm();
    form.field('name'); form.setError('name', 'Taken.');
    form.setValue('profile.age', '3');
    form.field('profile.age').input['@blur'](event(null));
    await vi.waitFor(() => expect(form.errors).toEqual({ name: 'Taken.', 'profile.age': 'Minimum value is 18' }));
    form.setValue('name', 'Free');
    await vi.waitFor(() => expect(form.errors).toEqual({ 'profile.age': 'Minimum value is 18' }));
  });

  it('ignores the result of an older check', async () => {
    const releases: ((ok: boolean) => void)[] = [];
    const slow = input.object({ title: input.string().refine(() => new Promise<boolean>(resolve => releases.push(resolve)), 'Taken.') });
    const form = createForm({}, slow, { values: { title: '' }, action: () => {}, validateOn: 'input' });
    form.setValue('title', 'one'); form.setValue('title', 'two');
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[1]!(true); releases[0]!(false);
    await new Promise(resolve => setTimeout(resolve));
    expect(form.errors).toEqual({});
  });
});

describe('submit', () => {
  it('stops at an invalid form, and shows a hidden error for the whole form', async () => {
    const { form, action } = makeForm({ ...start(), name: '', items: [{ name: '' }] });
    form.field('name');
    expect(await form.submit()).toMatchObject({ status: 'invalid', errors: { name: 'This field is required' } });
    expect(action).not.toHaveBeenCalled();
    expect(form.error).toBe('This field is required');
    form.field('items.0.name');
    await form.submit();
    expect(form.error).toBeUndefined();
    expect(form.errors).toEqual({ name: 'This field is required', 'items.0.name': 'This field is required' });
  });

  it('gives the parsed data to a function', async () => {
    const onSuccess = vi.fn();
    const { form, action } = makeForm(start(), { onSuccess });
    form.setValue('name', 'Grace');
    expect(await form.submit()).toEqual({ status: 'submitted', result: 'saved' });
    expect(action).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Grace', profile: { age: 21 } }));
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith('saved', form);
    expect(form).toMatchObject({ submitted: true, dirty: false, pending: false, result: 'saved' });
    form.setValue('name', 'x');
    expect(form.submitted).toBe(false);
  });

  it('gives the raw values to a server method, and calls the proxy that is there at submit', async () => {
    class Owner {
      form = createForm(this, schema, { values: start(), action: this.save });
      @Server() async save(_data: { name: string }) { return 'local'; }
    }
    const owner = new Owner();
    const proxy = vi.fn(async () => 'remote');
    owner.save = proxy;
    expect(await owner.form.submit()).toEqual({ status: 'submitted', result: 'remote' });
    expect(proxy).toHaveBeenCalledExactlyOnceWith(start());
  });

  it('is pending during the action and refuses a second submit', async () => {
    let finish!: () => void;
    const { form, action } = makeForm(start(), { action: () => new Promise<void>(resolve => { finish = resolve; }) });
    const first = form.submit();
    expect(form.pending).toBe(true);
    expect(form.attributes['aria-busy']).toBe('true');
    expect(await form.submit()).toEqual({ status: 'busy' });
    form.setValue('name', 'Later');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    finish();
    expect(await first).toMatchObject({ status: 'submitted' });
    expect(form).toMatchObject({ pending: false, submitted: false, dirty: true });
    expect(action).not.toHaveBeenCalled();
  });

  it('puts the field errors of the server at the fields, except at a field that changed', async () => {
    let reject!: (error: unknown) => void;
    const { form } = makeForm(start(), { action: () => new Promise<never>((_resolve, fail) => { reject = fail; }) });
    form.field('name'); form.field('profile.age');
    const first = form.submit();
    await vi.waitFor(() => expect(reject).toBeTypeOf('function'));
    form.setValue('name', 'Other');
    reject(new RpcError('COSSACK_VALIDATION_FAILED', 'Fix the fields.', { fieldErrors: { name: 'Taken.', 'profile.age': 'Too young.', _: 'Review it.' } }));
    expect(await first).toEqual({ status: 'invalid', errors: { 'profile.age': 'Too young.', _: 'Review it.' } });
    expect(form.errors).toEqual({ 'profile.age': 'Too young.' });
    expect(form.error).toBe('Review it.');
  });

  it('keeps the message of the whole form until the next submit', async () => {
    const refuse = vi.fn().mockRejectedValueOnce(new ClientVisibleError('Card refused.')).mockResolvedValue(undefined);
    const { form } = makeForm(start(), { action: refuse });
    await form.submit();
    form.setValue('name', 'Other');
    form.field('name').input['@blur'](event(null));
    await new Promise(resolve => setTimeout(resolve));
    expect(form.error).toBe('Card refused.');
    const again = form.submit();
    expect(form.error).toBeUndefined();
    expect(await again).toMatchObject({ status: 'submitted' });
  });

  it('shows only messages that are meant for the user', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = async (error: unknown) => { const { form } = makeForm(start(), { action: async () => { throw error; } }); expect(await form.submit()).toEqual({ status: 'failed', error }); return form.error; };
    expect(await failing(new ClientVisibleError('Card refused.'))).toBe('Card refused.');
    expect(await failing(new RpcError('COSSACK_RPC_RATE_LIMITED', 'Too many requests.'))).toBe('Too many requests.');
    expect(await failing(new RpcError('COSSACK_RPC_INTERNAL', 'PRIVATE'))).toBe('Could not submit the form. Try again.');
    expect(log).not.toHaveBeenCalled();
    expect(await failing(new Error('PRIVATE'))).toBe('Could not submit the form. Try again.');
    expect(log).toHaveBeenCalledOnce();
  });

  it('takes an ActionValidationError of a function', async () => {
    const { form } = makeForm(start(), { action: async () => { throw new ActionValidationError({ name: 'Taken.' }); } });
    form.field('name');
    expect(await form.submit()).toEqual({ status: 'invalid', errors: { name: 'Taken.' } });
    expect(form.errors).toEqual({ name: 'Taken.' });
  });
});

describe('reset', () => {
  it('goes back to the last saved or loaded values, and clear() to the declared ones', async () => {
    const { form } = makeForm();
    form.reset({ ...start(), name: 'Loaded', extra: 'PRIVATE' } as Raw);
    expect(form.values).toEqual({ ...start(), name: 'Loaded' });
    form.setValue('name', 'Saved'); await form.submit(); form.setValue('name', ''); form.setError('name', 'x');
    form.reset();
    expect(form.values.name).toBe('Saved');
    expect(form.errors).toEqual({});
    form.clear();
    expect(form.values.name).toBe('Ada');
    expect(form.dirty).toBe(false);
  });
});

describe('in a page', () => {
  function mount(library: 'zod' | 'valibot') {
    const account = library === 'zod' ? z.object({ email: z.email('Bad email.'), terms: z.literal(true, 'Accept them.') })
      : v.object({ email: v.pipe(v.string(), v.email('Bad email.')), terms: v.literal(true, 'Accept them.') });
    const container = document.createElement('div'); document.body.appendChild(container);
    const action = vi.fn(async (_data: { email: string; terms: true }) => {});
    const view = () => {
      const email = form.field('email'), terms = form.field('terms');
      render(html`<form ...=${form.attributes}><p ...=${form.message}>${form.error}</p>
        <label ...=${email.label}>Email</label><input type="email" ...=${email.input}><p ...=${email.message}>${email.error}</p>
        <input ...=${terms.input}><p ...=${terms.message}>${terms.error}</p><button ?disabled=${form.pending}>Send</button></form>`, container as any);
    };
    const form = createForm({ requestUpdate: view }, account, { values: { email: '', terms: false as true }, action });
    view();
    return { container, action, form, element: container.querySelector('form')!, email: container.querySelector<HTMLInputElement>('[name=email]')!, terms: container.querySelector<HTMLInputElement>('[name=terms]')! };
  }

  it.each(['zod', 'valibot'] as const)('binds, checks, focuses and submits with %s', async library => {
    const { container, action, form, element, email, terms } = mount(library);
    const submit = () => element.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(submit()).toBe(false);
    await vi.waitFor(() => expect(container.querySelector('#form-email-error')!.textContent).toBe('Bad email.'));
    expect(container.querySelector('#form-terms-error')!.textContent).toBe('Accept them.');
    expect(document.activeElement).toBe(email);
    expect(email.getAttribute('aria-describedby')).toBe('form-email-error');
    email.value = 'ada@example.com'; email.dispatchEvent(new Event('input', { bubbles: true }));
    terms.checked = true; terms.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(form.errors).toEqual({}));
    submit();
    await vi.waitFor(() => expect(form.submitted).toBe(true));
    expect(action).toHaveBeenCalledExactlyOnceWith({ email: 'ada@example.com', terms: true });
    email.value = 'x'; email.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('reset', { cancelable: true, bubbles: true }));
    expect(email.value).toBe('ada@example.com');
  });

  it('focuses the message of the form when no field has an error', async () => {
    const { container, action, element, email, terms } = mount('zod');
    email.value = 'ada@example.com'; email.dispatchEvent(new Event('input', { bubbles: true }));
    terms.checked = true; terms.dispatchEvent(new Event('change', { bubbles: true }));
    action.mockRejectedValue(new ClientVisibleError('Closed.'));
    element.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await vi.waitFor(() => expect(document.activeElement).toBe(container.querySelector('#form-message')));
    expect(container.querySelector('#form-message')!.textContent).toBe('Closed.');
  });

  it('clears a file input and sets a multiple select on reset', () => {
    const { form } = makeForm();
    document.body.innerHTML = '<input type="file" id="form-attachment"><select multiple id="form-tags"><option value="one">1</option><option value="two">2</option></select>';
    const control = document.querySelector('input')!, select = document.querySelector('select')!;
    let name = 'fakepath/x'; Object.defineProperty(control, 'value', { get: () => name, set: value => { name = value; } });
    form.field('attachment', { kind: 'file' }); form.field('tags');
    form.setValue('attachment', new File(['x'], 'x')); form.setValue('tags', ['two']);
    expect([...select.options].map(option => option.selected)).toEqual([false, true]);
    form.reset();
    expect(name).toBe('');
    expect([...select.options].map(option => option.selected)).toEqual([true, false]);
  });
});

describe('state of the server and navigation', () => {
  it('starts from the state that the server sent, before or after the form exists', () => {
    const snapshot = { form: { initial: { ...start(), name: 'Loaded' }, values: { ...start(), name: '' }, errors: { name: 'Taken.' }, submitted: true as const } };
    const early = {}; hydrateForms(early, snapshot);
    const { form: late, owner } = makeForm(); hydrateForms(owner, snapshot);
    for (const form of [createForm(early, schema, { values: start(), action: () => {} }), late]) {
      expect(form).toMatchObject({ errors: { name: 'Taken.' }, submitted: true, dirty: true });
      form.reset();
      expect(form.values.name).toBe('Loaded');
    }
  });

  it('keeps typed values when the same page loads again', () => {
    const before = makeForm(), after = makeForm({ ...start(), name: 'Fresh' }), clean = makeForm();
    before.form.setValue('name', 'Typed'); before.form.setError('name', 'Taken.');
    adoptForms(after.owner, captureForms(before.owner));
    expect(after.form).toMatchObject({ dirty: true, errors: { name: 'Taken.' } });
    expect(after.form.values.name).toBe('Typed');
    after.form.reset();
    expect(after.form.values.name).toBe('Fresh');
    adoptForms(after.owner, captureForms(clean.owner));
    expect(after.form.values.name).toBe('Fresh');
  });
});
