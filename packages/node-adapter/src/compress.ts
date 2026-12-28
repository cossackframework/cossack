import { constants, createBrotliCompress, createGzip } from 'node:zlib';
import { Duplex } from 'node:stream';
import type { Context, Next } from 'hono';

const COMPRESSIBLE = /^(?:text\/(?!event-stream)|application\/(?:javascript|json|xml|wasm|manifest\+json|[\w.-]+\+(?:json|xml))|image\/(?:svg\+xml|x-icon)|font\/(?:ttf|otf))/i;
const MINIMUM_BYTES = 1024;

function acceptedEncoding(header: string | undefined): 'br' | 'gzip' | undefined {
    const weights = new Map((header ?? '').toLowerCase().split(',').map(part => {
        const [name, ...parameters] = part.split(';').map(value => value.trim());
        const quality = parameters.find(value => value.startsWith('q='));
        return [name, quality ? Number(quality.slice(2)) : 1] as const;
    }));
    const weight = (name: string) => weights.get(name) ?? weights.get('*') ?? 0;
    const br = weight('br'), gzip = weight('gzip');
    if (br > 0 && br >= gzip) return 'br';
    return gzip > 0 ? 'gzip' : undefined;
}

function encoder(encoding: 'br' | 'gzip', size: number | undefined) {
    // An answer of unknown length can be a stream, so each part goes out at once.
    if (encoding === 'gzip') return createGzip(size === undefined ? { flush: constants.Z_SYNC_FLUSH } : {});
    return createBrotliCompress({
        ...(size === undefined ? { flush: constants.BROTLI_OPERATION_FLUSH } : {}),
        params: { [constants.BROTLI_PARAM_QUALITY]: 4, ...(size === undefined ? {} : { [constants.BROTLI_PARAM_SIZE_HINT]: size }) },
    });
}

/** Compresses text answers with Brotli or gzip. `Cache-Control: no-transform` keeps an answer as it is. */
export async function compress(c: Context, next: Next): Promise<void> {
    await next();
    const response = c.res, { headers } = response;
    if (!response.body || response.status !== 200 || c.req.method === 'HEAD' || headers.has('Content-Encoding') || headers.has('Content-Range')) return;
    if (!COMPRESSIBLE.test(headers.get('Content-Type') ?? '') || /\bno-transform\b/i.test(headers.get('Cache-Control') ?? '')) return;
    const length = headers.get('Content-Length');
    const size = length === null ? undefined : Number(length);
    if (size !== undefined && size < MINIMUM_BYTES) return;

    const changed = new Headers(headers);
    if (!/\baccept-encoding\b|\*/i.test(headers.get('Vary') ?? '')) changed.append('Vary', 'Accept-Encoding');
    const encoding = acceptedEncoding(c.req.header('Accept-Encoding'));
    if (!encoding) {
        c.res = undefined;
        c.res = new Response(response.body, { status: 200, headers: changed });
        return;
    }
    changed.set('Content-Encoding', encoding);
    changed.delete('Content-Length');
    changed.delete('Accept-Ranges');
    const etag = headers.get('ETag');
    if (etag && !etag.startsWith('W/')) changed.set('ETag', `W/${etag}`);
    const body = response.body.pipeThrough(Duplex.toWeb(encoder(encoding, size)) as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>);
    c.res = undefined;
    c.res = new Response(body, { status: 200, headers: changed });
}
