import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { Cossack, Page } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { createPageMethodHandler } from '../src/page-method';

const contact = input.object({
  name: input.string({ required: true, message: 'Name is required' }),
  email: input.string({ email: true, message: 'Bad email' }),
});

@Page({ transport: 'http' })
class FormDataPage extends Cossack {
  async post() {
    const { data, errors, valid } = await this.c.getFormData(contact);
    return this.c.json({ data, errors, valid }, valid ? 200 : 400);
  }
}

describe('createPageMethodHandler — getFormData(schema)', () => {
  const app = new Hono();
  app.post('/form', createPageMethodHandler(FormDataPage, 'post'));

  it('parses and validates nested form data through post() of a page', async () => {
    const form = new FormData();
    form.append('name', 'Alice');
    form.append('email', 'alice@example.com');

    const res = await app.request('/form', { method: 'POST', body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.valid).toBe(true);
    expect(body.errors).toBeUndefined();
    expect(body.data).toEqual({ name: 'Alice', email: 'alice@example.com' });
  });

  it('returns validation errors when the data does not match', async () => {
    const form = new FormData();
    form.append('name', '');
    form.append('email', 'not-an-email');

    const res = await app.request('/form', { method: 'POST', body: form });
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.valid).toBe(false);
    expect(body.errors).toEqual({
      name: 'Name is required',
      email: 'Bad email',
    });
  });
});
