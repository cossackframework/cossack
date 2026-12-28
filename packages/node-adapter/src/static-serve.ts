import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import type { Context, Next } from 'hono';

export interface StaticServeOptions {
    root: string;
    prefix?: string;
    index?: boolean;
    cacheControl?: string | ((filePath: string, urlPath: string) => string | undefined);
}

function normalizeUrlPath(urlPath: string): string {
    let normalizedPath = urlPath;

    const queryIndex = normalizedPath.indexOf('?');
    if (queryIndex !== -1) {
        normalizedPath = normalizedPath.substring(0, queryIndex);
    }
    const hashIndex = normalizedPath.indexOf('#');
    if (hashIndex !== -1) {
        normalizedPath = normalizedPath.substring(0, hashIndex);
    }

    if (!normalizedPath.startsWith('/')) {
        normalizedPath = '/' + normalizedPath;
    }

    if (normalizedPath !== '/' && normalizedPath.endsWith('/')) {
        normalizedPath = normalizedPath.slice(0, -1);
    }

    return normalizedPath;
}

function normalizePrefix(prefix: string): string {
    let normalized = prefix.startsWith('/') ? prefix : '/' + prefix;
    while (normalized.length > 1 && normalized.endsWith('/')) normalized = normalized.slice(0, -1);
    return normalized;
}

/** Files with an equal time and size count as the same. */
function weakEtag(stats: fs.Stats): string {
    return `W/"${Math.floor(stats.mtimeMs).toString(16)}-${stats.size.toString(16)}"`;
}

function matchesIfNoneMatch(header: string, etag: string): boolean {
    const opaque = etag.replace(/^W\//, '');
    return header.split(',').some(candidate => {
        const value = candidate.trim();
        return value === '*' || value.replace(/^W\//, '') === opaque;
    });
}

function pastDate(value: string | undefined, now: number): number | undefined {
    const date = value ? Date.parse(value) : NaN;
    return Number.isFinite(date) && date <= now ? date : undefined;
}

function notModified(c: Context, etag: string, lastModified: number, now: number): boolean {
    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch) return matchesIfNoneMatch(ifNoneMatch, etag);
    const since = pastDate(c.req.header('if-modified-since'), now);
    return since !== undefined && lastModified <= since;
}

type ByteRange = { start: number; end: number };

/** `undefined` sends the whole file. `null` means that the range is outside the file. */
function parseRange(header: string | undefined, size: number): ByteRange | null | undefined {
    if (!header) return undefined;
    const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
    if (!match || (!match[1] && !match[2])) return undefined;
    const [, first, last] = match;
    if (!first) {
        const suffix = Number(last);
        return suffix === 0 || size === 0 ? null : { start: Math.max(0, size - suffix), end: size - 1 };
    }
    const start = Number(first), end = last ? Number(last) : Infinity;
    if (end < start) return undefined;
    return start >= size ? null : { start, end: Math.min(end, size - 1) };
}

/** `If-Range` never matches a weak ETag. */
function rangeStillApplies(ifRange: string | undefined, lastModified: number, now: number): boolean {
    if (ifRange === undefined) return true;
    const value = ifRange.trim();
    if (value.startsWith('"') || value.startsWith('W/')) return false;
    return pastDate(value, now) === lastModified && now - lastModified >= 1000;
}

export function serveStatic(options: StaticServeOptions) {
    const { root, index = true, cacheControl } = options;
    const prefix = normalizePrefix(options.prefix ?? '/');
    const resolvedRoot = path.resolve(root);
    const rootPrefix = resolvedRoot + path.sep;

    const containsRoot = (filePath: string): boolean => {
        const resolved = path.resolve(filePath);
        return resolved === resolvedRoot || resolved.startsWith(rootPrefix);
    };

    return async (c: Context, next: Next) => {
        const method = c.req.method;
        if (method !== 'GET' && method !== 'HEAD') {
            return next();
        }

        const urlPath = normalizeUrlPath(c.req.path);

        let relativePath: string;
        if (prefix === '/') relativePath = urlPath;
        else if (urlPath === prefix) relativePath = '/';
        else if (urlPath.startsWith(prefix + '/')) relativePath = urlPath.slice(prefix.length);
        else return next();

        let filePath: string;
        if (relativePath === '/') {
            if (!index) return next();
            filePath = path.join(root, 'index.html');
        } else {
            filePath = path.join(root, relativePath);
        }

        if (!containsRoot(filePath)) {
            return next();
        }

        let file: fs.promises.FileHandle | undefined;
        try {
            let stats = await fs.promises.stat(filePath);
            if (stats.isDirectory()) {
                if (!index) return next();
                filePath = path.join(filePath, 'index.html');
                stats = await fs.promises.stat(filePath);
            }

            // A symlink inside the root can point outside it.
            const [realRoot, realFile] = await Promise.all([
                fs.promises.realpath(resolvedRoot),
                fs.promises.realpath(filePath),
            ]);
            const relative = path.relative(realRoot, realFile);
            if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return next();
            if (!stats.isFile()) return next();

            if (method === 'GET') {
                file = await fs.promises.open(realFile, 'r');
                stats = await file.stat();
                if (!stats.isFile()) return next();
            }

            const now = Date.now();
            const etag = weakEtag(stats);
            const lastModified = Math.min(Math.floor(stats.mtimeMs / 1000), Math.floor(now / 1000)) * 1000;
            const headers = new Headers({ ETag: etag });
            const resolvedCacheControl = typeof cacheControl === 'function'
                ? cacheControl(filePath, urlPath)
                : cacheControl;
            if (resolvedCacheControl) headers.set('Cache-Control', resolvedCacheControl);

            if (notModified(c, etag, lastModified, now)) {
                return new Response(null, { status: 304, headers });
            }
            headers.set('Last-Modified', new Date(lastModified).toUTCString());
            headers.set('Accept-Ranges', 'bytes');

            const range = method === 'GET' && rangeStillApplies(c.req.header('if-range'), lastModified, now)
                ? parseRange(c.req.header('range'), stats.size)
                : undefined;
            if (range === null) {
                return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stats.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': '0' } });
            }

            headers.set('Content-Type', getContentType(filePath));
            headers.set('X-Content-Type-Options', 'nosniff');
            const start = range?.start ?? 0, end = range?.end ?? stats.size - 1;
            const status = range ? 206 : 200;
            if (range) headers.set('Content-Range', `bytes ${start}-${end}/${stats.size}`);
            headers.set('Content-Length', String(end - start + 1));
            if (!file || stats.size === 0) return new Response(null, { status, headers });

            // `end` is inclusive. The stream closes the file.
            const stream = file.createReadStream({ start, end, autoClose: true });
            file = undefined;
            return new Response(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, { status, headers });
        } catch {
            return next();
        } finally {
            await file?.close().catch(() => {});
        }
    };
}

export function createStaticAssets(options: StaticServeOptions): { fetch(request: Request): Promise<Response> } {
    const app = new Hono();
    app.use('*', serveStatic(options));
    app.notFound(() => new Response(null, { status: 404, headers: { 'Content-Length': '0' } }));
    return { fetch: async request => app.fetch(request) };
}

function getContentType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const contentTypes: Record<string, string> = {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.mjs': 'text/javascript; charset=utf-8',
        '.cjs': 'text/javascript; charset=utf-8',
        '.json': 'application/json',
        '.map': 'application/json',
        '.webmanifest': 'application/manifest+json',
        '.xml': 'application/xml',
        '.txt': 'text/plain; charset=utf-8',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.avif': 'image/avif',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
        '.otf': 'font/otf',
        '.wasm': 'application/wasm',
        '.mp3': 'audio/mpeg',
        '.mp4': 'video/mp4',
        '.webm': 'video/webm',
        '.csv': 'text/csv; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
        '.eot': 'application/vnd.ms-fontobject',
        '.pdf': 'application/pdf',
        '.zip': 'application/zip',
    };

    return contentTypes[ext] || 'application/octet-stream';
}
