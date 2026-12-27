// @vitest-environment node
import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { Cossack } from '../src/shared/cossack';
import { Server } from '../src/shared/decorators';
import { RateLimit } from '../src/shared/rate-limit';
import { ActionValidationError, ClientVisibleError } from '../src/shared/errors';
import { __resetFlashForTests, setFlashStoreGetter, type FlashStore } from '../src/shared/flash';
import { createForm } from '../src/shared/form';

const schema = z.object({
  title: z.string().min(3, 'Too short.'),
  count: z.string().transform(Number),
  open: z.boolean(),
  tags: z.array(z.string()),
  items: z.array(z.object({ name: z.string(), done: z.boolean() })),
  password: z.string().optional(),
  file: z.file().optional(),
});
const values = { title: '', count: '1', open: true, tags: [], items: [{ name: '', done: false }], password: '' };
const save = vi.fn(async (_data: z.output<typeof schema>): Promise<unknown> => 'saved');
const authorize = vi.fn(async (): Promise<boolean> => true);

class Page extends Cossack {
  form = createForm(this, schema, { values, action: this.save });
  @Server({ input: schema, authorize }) async save(data: z.output<typeof schema>) { return save(data); }
  post() { return this.form.post(); }
  leave() { return this.redirect('/done'); }
}
let store: FlashStore;
beforeEach(() => { store = { outgoing: {}, incoming: {} }; setFlashStoreGetter(() => store); vi.clearAllMocks(); save.mockResolvedValue('saved'); authorize.mockResolvedValue(true); });
afterEach(() => { __resetFlashForTests(); });

// A browser sends an empty file input as a part with an empty file name.
const part = ([name, value]: [string, string]) => `--X\r\nContent-Disposition: form-data; name="${name}"${name === 'file' ? '; filename=""' : ''}\r\n\r\n${value}\r\n`;
async function post(pairs: [string, string][], Component: typeof Page = Page) {
  const body = `${pairs.map(part).join('')}--X--\r\n`;
  const app = new Hono<{ Variables: { user: undefined } }>();
  let page!: Page;
  app.post('/edit', async c => {
    page = new Component();
    await page.bootstrap({ context: c as unknown as Context, skipInit: true, skipGet: true });
    return page.post();
  });
  const response = await app.request('/edit?tab=1', { method: 'POST', body, headers: { 'content-type': 'multipart/form-data; boundary=X' } });
  return { response, page, next: () => { store = { outgoing: {}, incoming: store.outgoing }; return new Component(); } };
}
const good: [string, string][] = [['title', 'Hello'], ['count', '4'], ['tags[]', 'a'], ['items[0][name]', 'One'], ['items[1][name]', 'Two'], ['items[1][done]', 'on'], ['file', '']];

it('gives the posted form to the action in the shape of the values', async () => {
  const { response, next } = await post(good);
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('/edit?tab=1');
  expect(save).toHaveBeenCalledExactlyOnceWith({ title: 'Hello', count: 4, open: false, tags: ['a'], items: [{ name: 'One', done: false }, { name: 'Two', done: true }] });
  const page = next();
  expect(page.form).toMatchObject({ submitted: true, errors: {}, dirty: false });
  expect(page.form.values.title).toBe('');
});

it('keeps the errors and the typed values for the next request, without credentials', async () => {
  const { response, next } = await post([['title', 'No'], ['count', '4'], ['password', 'PRIVATE'], ['items[0][name]', 'One']]);
  expect(response.status).toBe(303);
  expect(save).not.toHaveBeenCalled();
  expect(JSON.stringify(store.outgoing)).not.toContain('PRIVATE');
  const page = next();
  expect(page.form.errors).toEqual({ title: 'Too short.' });
  expect(page.form.values).toEqual({ ...values, title: 'No', count: '4', open: false, items: [{ name: 'One', done: false }] });
  page.form.reset({ ...values, title: 'Loaded' });
  expect(page.form.values.title).toBe('No');
  expect(page.form.errors).toEqual({ title: 'Too short.' });
  expect(page.getInitialState().forms?.form).toMatchObject({ initial: { title: 'Loaded' }, values: { title: 'No' }, errors: { title: 'Too short.' } });
});

it('sends no form state when the form is as declared', () => {
  expect(new Page().getInitialState().forms).toBeUndefined();
});

it('keeps only the errors of large values, and always stays small', async () => {
  const large = await post([['title', 'No'], ['tags[]', 'x'.repeat(5000)]]);
  expect(large.next().form.values).toEqual(values);
  const { next } = await post([['title', 'No'], ...Array.from({ length: 200 }, (_, index): [string, string] => [`extra${index}`, 'x'])]);
  expect(JSON.stringify(store.outgoing).length).toBeLessThan(3000);
  expect(next().form.errors.title).toBe('Too short.');
});

it('does not keep the values with keep: false', async () => {
  class Private extends Page { override form = createForm(this, schema, { id: 'private', values, action: this.save, keep: false }); }
  const { next } = await post([['title', 'No']], Private);
  expect(next().form.values).toEqual(values);
  expect(next().form.errors).toEqual({});
});

it('keeps the errors of the action, and hides an unexpected one', async () => {
  save.mockRejectedValueOnce(new ActionValidationError({ title: 'Taken.' }));
  expect((await post(good)).next().form.errors).toEqual({ title: 'Taken.' });
  save.mockRejectedValueOnce(new ClientVisibleError('Closed.'));
  expect((await post(good)).next().form.error).toBe('Closed.');
  save.mockRejectedValueOnce(new Error('PRIVATE'));
  const { response } = await post(good);
  expect(response.status).toBe(500);
  expect(store.outgoing).toEqual({});
});

it('runs authorize and the rate limit of the action', async () => {
  authorize.mockResolvedValue(false);
  expect((await post(good)).response.status).toBe(500);
  expect(save).not.toHaveBeenCalled();
  class Limited extends Page { @RateLimit({ max: 0, key: () => 'one' }) override async save(data: z.output<typeof schema>) { return save(data); } }
  Reflect.defineMetadata('cossack:server-methods', { save: { input: schema } }, Limited);
  expect((await post(good, Limited as typeof Page)).response.status).toBe(429);
  expect(save).not.toHaveBeenCalled();
});

it('answers the response or the redirect of the action', async () => {
  save.mockResolvedValueOnce(new Response('file'));
  expect(await (await post(good)).response.text()).toBe('file');
  class Leaving extends Page { override async save() { return this.leave(); } }
  Reflect.defineMetadata('cossack:server-methods', { save: { input: schema } }, Leaving);
  const { response } = await post(good, Leaving as unknown as typeof Page);
  expect(response.headers.get('location')).toBe('/done');
});

it('refuses an action without input, and a post without a server method', async () => {
  class Open extends Cossack {
    form = createForm(this, schema, { values, action: this.save });
    @Server() async save(_data: z.output<typeof schema>) {}
  }
  expect(() => new Open()).toThrow(/Open\.save\(\), which does not check its input/);
  const form = createForm({}, schema, { values, action: () => {} });
  await expect(form.post()).rejects.toThrow(/needs a @Server method/);
});
