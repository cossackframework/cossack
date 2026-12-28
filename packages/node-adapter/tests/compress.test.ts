import { expect, it } from 'vitest';
import { Hono } from 'hono';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { compress } from '../src/compress';

const page = `<p>${'Hello compressed world. '.repeat(200)}</p>`;
const app = new Hono();
app.use('*', compress);
app.get('/page', c => { c.header('Set-Cookie', 'a=1'); c.header('ETag', '"one"'); return c.html(page); });
app.get('/sized', c => c.body(page, 200, { 'Content-Type': 'text/css', 'Content-Length': String(page.length), 'Accept-Ranges': 'bytes', Vary: 'Origin' }));
app.get('/small', c => c.body('body{}', 200, { 'Content-Type': 'text/css', 'Content-Length': '6' }));
app.get('/image', c => c.body(page, 200, { 'Content-Type': 'image/png' }));
app.get('/events', c => c.body(page, 200, { 'Content-Type': 'text/event-stream' }));
app.get('/fixed', c => c.body(page, 200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-transform' }));
app.get('/range', c => c.body(page, 206, { 'Content-Type': 'text/css', 'Content-Range': 'bytes 0-9/20' }));
app.get('/encoded', c => c.body(page, 200, { 'Content-Type': 'text/css', 'Content-Encoding': 'gzip' }));
const get = (path: string, encoding = 'gzip, deflate, br, zstd', method = 'GET') => app.request(path, { method, headers: { 'Accept-Encoding': encoding } });
const bytes = async (response: Response) => Buffer.from(await response.arrayBuffer());

it('compresses text with the encoding that the client prefers', async () => {
    const brotli = await get('/page');
    expect(brotli.headers.get('content-encoding')).toBe('br');
    expect(brotli.headers.get('vary')).toBe('Accept-Encoding');
    expect(brotli.headers.get('set-cookie')).toBe('a=1');
    expect(brotli.headers.get('etag')).toBe('W/"one"');
    const small = await bytes(brotli);
    expect(small.length).toBeLessThan(page.length / 5);
    expect(brotliDecompressSync(small).toString()).toBe(page);

    for (const accepted of ['gzip', 'gzip, br;q=0', 'br;q=0.5, gzip;q=0.8']) {
        const response = await get('/sized', accepted);
        expect(response.headers.get('content-encoding'), accepted).toBe('gzip');
        expect(response.headers.get('content-length')).toBeNull();
        expect(response.headers.get('accept-ranges')).toBeNull();
        expect(response.headers.get('vary')).toBe('Origin, Accept-Encoding');
        expect(gunzipSync(await bytes(response)).toString()).toBe(page);
    }
});

it('says that the answer depends on the encoding also when it is not compressed', async () => {
    const response = await get('/page', 'identity');
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    expect(await response.text()).toBe(page);
});

it.each(['/small', '/image', '/events', '/fixed', '/range'])('leaves %s as it is', async path => {
    const response = await get(path);
    expect(response.headers.get('content-encoding')).toBeNull();
});

it('does not compress twice, and sends no body for HEAD', async () => {
    expect((await bytes(await get('/encoded'))).toString()).toBe(page);
    const head = await get('/page', 'br', 'HEAD');
    expect(head.headers.get('content-encoding')).toBeNull();
});

it('sends each part of a stream at once', async () => {
    const encoder = new TextEncoder();
    let finish = () => {};
    const app = new Hono();
    app.use('*', compress);
    app.get('/', c => c.body(new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode('first '));
        finish = () => { controller.enqueue(encoder.encode('second')); controller.close(); };
    } }), 200, { 'Content-Type': 'text/plain' }));
    for (const encoding of ['gzip', 'br']) {
        const response = await app.request('/', { headers: { 'Accept-Encoding': encoding } });
        const reader = response.body!.getReader();
        const parts = [(await reader.read()).value!];
        finish();
        for (let next = await reader.read(); !next.done; next = await reader.read()) parts.push(next.value);
        const all = Buffer.concat(parts);
        expect((encoding === 'gzip' ? gunzipSync(all) : brotliDecompressSync(all)).toString()).toBe('first second');
    }
});
