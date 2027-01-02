import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { Hono, type Context } from 'hono';
import { Cossack, Page } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { defineApi } from '../src/api';
import { createPageMethodHandler } from '../src/page-method';

function streamOf(bytes: number) {
    let sent = 0;
    return new ReadableStream<Uint8Array>({
        pull(controller) {
            if (sent >= bytes) { controller.close(); return; }
            const chunk = new Uint8Array(Math.min(256, bytes - sent)).fill(97);
            sent += chunk.byteLength;
            controller.enqueue(chunk);
        },
    });
}

const limits = { maxBodyBytes: 1024 };
@Page({ transport: 'http' })
class FormPage extends Cossack {
    async post() { return this.c.json({ keys: Object.keys(await this.c.req.json() as object).length }); }
}
@Page({ transport: 'http' })
class LargePage extends Cossack {
    static maxBodyBytes = 4096;
    async post() { return this.c.json({ size: (await this.c.req.arrayBuffer()).byteLength }); }
}
const keys = async ({ c }: { c: Context }) => c.json({ keys: Object.keys(await c.req.json() as object).length });
const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const streamed = (bytes: number) => ({ method: 'POST', body: streamOf(bytes), duplex: 'half' }) as RequestInit;

describe.each([
    ['a page method', createPageMethodHandler(FormPage, 'post', limits)],
    ['defineApi without a body schema', defineApi({ ...limits, handler: keys })],
])('the body limit of %s', (_name, handler) => {
    const app = new Hono();
    app.use('/read', async (c, next) => { await c.req.json(); await next(); });
    app.post('*', handler);

    it('reads a body under the limit', async () => {
        const response = await app.request('/', json({ a: 1, b: 2 }));
        expect([response.status, await response.json()]).toEqual([200, { keys: 2 }]);
    });

    it('refuses a declared and a streamed body over the limit', async () => {
        for (const init of [json({ a: 'x'.repeat(2048) }), streamed(4096)]) {
            const response = await app.request('/', init);
            expect(response.status).toBe(413);
            expect(await response.json()).toMatchObject({ code: 'COSSACK_API_INPUT_TOO_LARGE' });
        }
    });

    it('leaves a body that a middleware read to the cache of Hono', async () => {
        expect(await (await app.request('/read', json({ a: 1 }))).json()).toEqual({ keys: 1 });
    });
});

describe('the body limit', () => {
    it('comes from a static maxBodyBytes of the page', async () => {
        const app = new Hono().post('/', createPageMethodHandler(LargePage, 'post', limits));
        expect(await (await app.request('/', streamed(3000))).json()).toEqual({ size: 3000 });
        expect((await app.request('/', streamed(5000))).status).toBe(413);
    });

    it('answers 413 when the handler hides the read error', async () => {
        const app = new Hono().post('/', defineApi({ ...limits, handler: async ({ c }) => { await c.req.text().catch(() => {}); return c.json({ ok: true }); } }));
        expect((await app.request('/', streamed(4096))).status).toBe(413);
    });

    it('can be higher than 16 MiB, or off, without a body schema', async () => {
        const size = async ({ c }: { c: Context }) => c.json({ size: (await c.req.arrayBuffer()).byteLength });
        for (const maxBodyBytes of [40 * 1024 * 1024, Infinity]) {
            const app = new Hono().post('/', defineApi({ maxBodyBytes, handler: size }));
            const body = new Uint8Array(33 * 1024 * 1024);
            expect(await (await app.request('/', { method: 'POST', body })).json()).toEqual({ size: body.byteLength });
        }
        const app = new Hono().post('/', defineApi({ handler: size }));
        expect((await app.request('/', { method: 'POST', headers: { 'content-length': String(33 * 1024 * 1024) }, body: streamOf(10), duplex: 'half' } as RequestInit)).status).toBe(413);
        expect(() => defineApi({ input: { body: input.object({}) }, maxBodyBytes: 40 * 1024 * 1024, handler: size })).toThrow('Invalid API contract');
    });

    it('keeps the request when its declared length is within the limit, because R2 needs a known length', async () => {
        let original: Request | undefined, seen: Request | undefined;
        const app = new Hono();
        app.use('*', async (c, next) => { original = c.req.raw; await next(); });
        app.post('/', defineApi({ ...limits, handler: ({ c }) => { seen = c.req.raw; return c.body(null, 204); } }));
        await app.request('/', { method: 'POST', headers: { 'content-length': '10' }, body: streamOf(10), duplex: 'half' } as RequestInit);
        expect(seen).toBe(original);
        await app.request('/', streamed(10));
        expect(seen).not.toBe(original);
    });
});
