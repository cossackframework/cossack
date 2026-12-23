import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cossack, ClientVisibleError, Page, Server, State, input, type UploadStream } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { proxyHttpMethods } from '../../core/src/shared/method-proxy';
import { computeRouteIds } from '../src/route-ids';

/** `@Server({ upload: { maxBytes } })`: the method reads its file from the request. */
const { registry, seen } = vi.hoisted(() => ({
    registry: { pages: {} as Record<string, any>, layouts: {}, loadings: {} },
    seen: { runs: 0, sentWhenCalled: -1, sent: 0, denied: false, leaked: undefined as any },
}));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

const KIB = 1024;
const TYPE = 'application/vnd.cossack.upload';

async function count(stream: ReadableStream<Uint8Array>): Promise<number> {
    let bytes = 0;
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) bytes += chunk.byteLength;
    return bytes;
}

@Page({ transport: 'http', middlewares: [async (c, next) => seen.denied ? c.json({ error: 'Denied' }, 403) : next()] })
class FilesPage extends Cossack {
    @State() last = '';
    @Server({ upload: { maxBytes: 256 * KIB } })
    async save(folder: string, file: UploadStream) {
        seen.runs++; seen.sentWhenCalled = seen.sent;
        const bytes = await count(file.stream());
        this.last = file.name;
        return { folder, name: file.name, type: file.type, size: file.size, bytes };
    }
    @Server({ upload: { maxBytes: 256 * KIB } }) async twice(file: UploadStream) { await count(file.stream()); file.stream(); }
    @Server({ upload: { maxBytes: 256 * KIB } }) async ignore(file: UploadStream) { seen.leaked = file; return 'ignored'; }
    @Server({ upload: { maxBytes: 256 * KIB } }) async reject(file: UploadStream) {
        const reader = file.stream().getReader(); await reader.read(); await reader.cancel();
        throw new ClientVisibleError('Not a picture');
    }
    @Server({ upload: { maxBytes: 256 * KIB } }) async *chunks(file: UploadStream) {
        let bytes = 0;
        for await (const chunk of file.stream() as unknown as AsyncIterable<Uint8Array>) yield bytes += chunk.byteLength;
        return bytes;
    }
    @Server({ upload: { maxBytes: 256 * KIB }, input: input.args(input.string({ required: true }), input.upload({ mediaTypes: ['image/png'] })) })
    async picture(title: string, file: UploadStream) { return `${title}:${await count(file.stream())}`; }
    @Server() async plain(value: unknown) { seen.runs++; return value; }
    render() { return html`files`; }
}
const path = '/src/pages/files/index.ts';
registry.pages[path] = { default: FilesPage };
const routeId = computeRouteIds([path], []).routePathToIdMap.get(path)!;
const { createApp } = await import('../src/router');

/** A request body that counts what the server pulled from it. */
function body(call: Record<string, unknown>, file: Uint8Array, chunkBytes = 16 * KIB) {
    const line = new TextEncoder().encode(`${JSON.stringify({ componentRouteId: routeId, state: {}, ...call })}\n`);
    const all = new Uint8Array(line.length + file.length);
    all.set(line); all.set(file, line.length);
    let offset = 0;
    seen.sent = 0;
    return new ReadableStream<Uint8Array>({
        pull(controller) {
            if (offset >= all.length) { controller.close(); return; }
            controller.enqueue(all.slice(offset, offset += chunkBytes));
            seen.sent = Math.min(offset, all.length);
        },
    }, { highWaterMark: 0 });
}
const send = (stream: ReadableStream<Uint8Array>, options = {}, headers = {}) => createApp(options).request('/upload', {
    method: 'POST', body: stream, duplex: 'half', headers: { Origin: 'http://localhost', 'Content-Type': TYPE, ...headers },
} as RequestInit, {} as any);
const marker = { _cossack_file_id: 'file_0' };
const upload = (action: string, size: number, more: Record<string, unknown> = {}, options = {}) =>
    send(body({ action, payload: [marker], file: { name: 'a.bin', type: '', size }, ...more }, new Uint8Array(size)), options);

describe('a streamed upload', () => {
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); seen.runs = 0; seen.denied = false; });

    it('runs the method before the file arrives, and past rpc.maxUploadBytes', async () => {
        const response = await upload('save', 200 * KIB, { payload: ['docs', marker] }, { rpc: { maxUploadBytes: 1 * KIB } });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ last: 'a.bin', _cossack_return: { folder: 'docs', name: 'a.bin', size: 200 * KIB, bytes: 200 * KIB } });
        expect(seen.sentWhenCalled).toBeLessThan(32 * KIB);
        expect(seen.sent).toBeGreaterThan(200 * KIB);
    });

    it('takes an empty file and a call split across chunks', async () => {
        const empty = await upload('save', 0, { payload: ['', marker] });
        expect((await empty.json() as any)._cossack_return).toMatchObject({ size: 0, bytes: 0 });
        const split = await send(body({ action: 'save', payload: ['héllo', marker], file: { name: 'ü.txt', type: 'text/plain', size: 10 } }, new Uint8Array(10), 1));
        expect((await split.json() as any)._cossack_return).toMatchObject({ folder: 'héllo', name: 'ü.txt', bytes: 10 });
    });

    it('refuses a file over the method limit without reading it as the method', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const response = await upload('save', 257 * KIB, { payload: ['', marker] });
        expect(response.status).toBe(413);
        expect(await response.json()).toMatchObject({ code: 'COSSACK_RPC_UPLOAD_TOO_LARGE' });
        expect(seen.runs).toBe(0);
        expect(logged).toHaveBeenCalledWith(expect.objectContaining({ code: 'COSSACK_RPC_UPLOAD_TOO_LARGE', bytes: 257 * KIB, limitBytes: 256 * KIB }));
    });

    it.each([['fewer', 10, 20], ['more', 20, 10]])('fails the stream of a request with %s bytes than it declared', async (_name, actual, size) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const response = await send(body({ action: 'save', payload: ['', marker], file: { name: 'a', type: '', size } }, new Uint8Array(actual)));
        expect(response.status).toBe(500);
        expect(await response.json()).toMatchObject({ code: 'COSSACK_RPC_INTERNAL_ERROR' });
    });

    it('runs the page guards first', async () => {
        seen.denied = true;
        expect((await upload('save', 10, { payload: ['', marker] })).status).toBe(403);
        expect(seen.runs).toBe(0);
        expect(seen.sent).toBeGreaterThan(10); // the unread body is still discarded
    });

    it('bounds the call like a JSON one', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const response = await upload('save', 10, { payload: ['x'.repeat(4 * KIB), marker] }, { rpc: { maxRequestBytes: KIB } });
        expect(response.status).toBe(413);
        expect(await response.json()).toMatchObject({ code: 'COSSACK_RPC_REQUEST_TOO_LARGE' });
    });

    it('refuses a malformed call, a foreign origin and a method that takes no stream', async () => {
        const file = { name: 'a', type: '', size: 1 };
        const one = new Uint8Array(1);
        for (const call of [
            { action: 'save', payload: ['', marker] },
            { action: 'save', payload: ['', marker], file: { ...file, size: -1 } },
            { action: 'save', payload: [marker, marker], file },
            { action: 'save', payload: [''], file },
            { action: 'save', payload: ['', { _cossack_file_id: 'file_1' }], file },
            { action: 'plain', payload: [marker], file },
        ]) {
            const response = await send(body(call, one));
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({ code: 'COSSACK_RPC_REQUEST_INVALID' });
        }
        expect((await send(body({ action: 'save', payload: ['', marker], file }, one), {}, { Origin: 'https://evil.test' })).status).toBe(403);
        const json = await createApp().request('/crpc', { method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
            body: JSON.stringify({ componentRouteId: routeId, state: {}, action: 'save', payload: ['', { name: 'a', size: 1 }] }) }, {} as any);
        expect(json.status).toBe(400);
        expect(seen.runs).toBe(0);
    });

    it('is read once, and only while its method runs', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        expect((await upload('twice', 10)).status).toBe(500);
        const ignored = await upload('ignore', 40 * KIB);
        expect((await ignored.json() as any)._cossack_return).toBe('ignored');
        expect(seen.sent).toBeGreaterThan(40 * KIB);
        await expect(count(seen.leaked.stream())).rejects.toThrow(/closed/);
    });

    it('answers a method that stops reading early', async () => {
        const response = await upload('reject', 100 * KIB);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ error: 'Not a picture' });
        expect(seen.sent).toBeGreaterThan(100 * KIB);
    });

    it('stays readable while a generator replies', async () => {
        const response = await upload('chunks', 100 * KIB);
        const frames = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
        expect(frames.length).toBeGreaterThan(5);
        expect(frames.at(-1)).toMatchObject({ type: 'done', value: 100 * KIB });
    });

    it('checks input.upload() with the other arguments', async () => {
        const file = { name: 'a.png', type: 'image/png', size: 3 };
        const good = await send(body({ action: 'picture', payload: ['cat', marker], file }, new Uint8Array(3)));
        expect((await good.json() as any)._cossack_return).toBe('cat:3');
        const bad = await send(body({ action: 'picture', payload: ['cat', marker], file: { ...file, type: 'text/html' } }, new Uint8Array(3)));
        expect(bad.status).toBe(400);
        expect(await bad.json()).toMatchObject({ code: 'COSSACK_VALIDATION_FAILED' });
    });

    describe('from the browser proxy', () => {
        const client = () => {
            const component: any = { constructor: FilesPage, loading: {}, __cossack_proxies: new Map(), last: '',
                getInitialStateFromWindow: () => ({ componentRouteId: routeId }), getPublicState: () => ({ last: component.last }),
                getProperty: (key: string) => component[key], setProperty: (key: string, value: unknown) => { component[key] = value; },
                requestUpdate() {}, hasMethod: () => false, getMethod() {}, consume() {} };
            for (const name of ['FileList', 'Node', 'Event', 'Window']) if (!(name in globalThis)) vi.stubGlobal(name, class {});
            vi.stubGlobal('window', { location: { search: '' } });
            const app = createApp();
            const fetch = vi.fn((url: string, init: any) => app.request(url, { ...init, headers: { ...init.headers, Origin: 'http://localhost' } }, {} as any));
            vi.stubGlobal('fetch', fetch);
            proxyHttpMethods(component, [{ name: 'save' }]);
            return { component, fetch };
        };

        it('sends the File it is given', async () => {
            const { component, fetch } = client();
            const result = await component.save('docs', new File(['héllo'], 'hi.txt', { type: 'text/plain' }));
            expect(result).toMatchObject({ folder: 'docs', name: 'hi.txt', type: 'text/plain', bytes: 6 });
            expect(component.last).toBe('hi.txt');
            expect(fetch.mock.calls[0]![1].body).toBeInstanceOf(Blob);
        });

        it('fails before the request without exactly one file, or over the limit', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const { component, fetch } = client();
            await expect(component.save('docs')).rejects.toMatchObject({ code: 'COSSACK_RPC_REQUEST_INVALID' });
            await expect(component.save(new File(['a'], 'a'), new File(['b'], 'b'))).rejects.toMatchObject({ code: 'COSSACK_RPC_REQUEST_INVALID' });
            await expect(component.save('docs', new File([new Uint8Array(257 * KIB)], 'big'))).rejects.toMatchObject({ code: 'COSSACK_RPC_UPLOAD_TOO_LARGE' });
            expect(fetch).not.toHaveBeenCalled();
            expect(component.loading).toEqual({});
        });
    });

    it('checks the declared limit', () => {
        expect(() => Server({ upload: { maxBytes: 0 } })).toThrow(/upload\.maxBytes/);
        expect(() => Server({ upload: {} as any })).toThrow(/upload\.maxBytes/);
    });
});
