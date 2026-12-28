import { RpcError } from '@cossackframework/core';
import { __readRpcTargetSteps, __restoreWire, RPC_UPLOAD_STREAM_CONTENT_TYPE } from '@cossackframework/core/internal';
import { TRANSPORT_ROUTES } from '../transport-routes.js';
import type { Context } from 'hono';
import { parseBody } from 'hono/utils/body';
import { declaredLengthExceeds, readBoundedBody } from '../request-body.js';
import { readUploadCall, RequestUpload, setRequestUpload } from './upload-stream.js';

const BODY_KEY = 'cossack:rpc-request';
const BODY_READ_KEY = 'cossack:rpc-body-read';

/** The whole body was read, so nothing is left to discard. */
export const isRpcBodyRead = (c: Context): boolean => c.get(BODY_READ_KEY) === true;

const invalid = (path: string): never => { throw new RpcError('COSSACK_RPC_REQUEST_INVALID', `Invalid RPC request at ${path}.`); };

export const RPC_JSON_REQUEST_MAX_BYTES = 1024 * 1024;
export const RPC_UPLOAD_REQUEST_MAX_BYTES = 32 * 1024 * 1024;

export interface RpcBodyLimits {
    jsonBytes?: number;
    uploadBytes?: number;
}

export class RpcRequestTooLarge extends RpcError {
    constructor(readonly limitBytes: number, readonly option: string, readonly bytes?: number) {
        super('COSSACK_RPC_REQUEST_TOO_LARGE',
            `The request${bytes === undefined ? '' : ` of ${bytes} bytes`} is over the ${limitBytes}-byte limit of server method calls (${option}).`,
            { status: 413 });
    }
}

async function readBody(c: Context, limit: number, option: string): Promise<Uint8Array<ArrayBuffer>> {
    if (declaredLengthExceeds(c.req.raw.headers, limit)) {
        void c.req.raw.body?.cancel().catch(() => {});
        const declared = Number(c.req.raw.headers.get('Content-Length'));
        throw new RpcRequestTooLarge(limit, option, Number.isSafeInteger(declared) ? declared : undefined);
    }
    let bytes: Uint8Array<ArrayBuffer>;
    // The server refuses a body longer than its declared length. The Node.js server reads `arrayBuffer()` without a stream.
    if (/^\d+$/.test(c.req.raw.headers.get('Content-Length')?.trim() ?? '')) {
        bytes = new Uint8Array(await c.req.raw.arrayBuffer());
        if (bytes.byteLength > limit) throw new RpcRequestTooLarge(limit, option);
    } else {
        const body = c.req.raw.body;
        bytes = body ? await readBoundedBody(body, limit, () => new RpcRequestTooLarge(limit, option)) : new Uint8Array();
    }
    c.set(BODY_READ_KEY, true);
    return bytes;
}

function restoreFiles(payload: unknown, fileFor: (id: string) => unknown): unknown {
    const restore = (value: any, path: string, depth: number): any => {
        if (depth > 256) invalid(path);
        if (value === null || typeof value !== 'object') return value;
        if (Object.hasOwn(value, '_cossack_file_id')) {
            const id = value._cossack_file_id;
            if (Object.keys(value).length !== 1 || typeof id !== 'string' || !/^file_[0-9]+$/.test(id)) invalid(path);
            return fileFor(id) ?? invalid(path);
        }
        if (Array.isArray(value)) return value.map((item, index) => restore(item, `${path}[${index}]`, depth + 1));
        const result = Object.create(null);
        for (const key of Object.keys(value)) result[key] = restore(value[key], `${path}.${key}`, depth + 1);
        return result;
    };
    return restore(payload, 'payload', 0);
}

async function readStreamedUpload(c: Context, jsonLimit: number): Promise<any> {
    const stream = c.req.raw.body;
    if (!stream) return invalid('(root)');
    const { call, reader, rest } = await readUploadCall(stream, jsonLimit, () => new RpcRequestTooLarge(jsonLimit, 'rpc.maxRequestBytes'));
    try {
        const body = JSON.parse(call);
        const file = body?.file;
        if (typeof file?.name !== 'string' || typeof file.type !== 'string' || !Number.isSafeInteger(file.size) || file.size < 0) invalid('file');
        delete body.file;
        const upload = new RequestUpload(file, reader, rest);
        let references = 0;
        body.payload = restoreFiles(body.payload, id => id === 'file_0' && ++references === 1 ? upload : undefined);
        if (references !== 1) invalid('payload');
        setRequestUpload(c, upload);
        return body;
    } catch (error) {
        reader.releaseLock();
        throw error;
    }
}

export async function readRpcRequest(c: Context, limits: RpcBodyLimits = {}): Promise<Record<string, any>> {
    const cached = c.get(BODY_KEY);
    if (cached) return cached;
    let body: any;
    const contentType = c.req.header('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
    if (c.req.path === TRANSPORT_ROUTES.upload && contentType === RPC_UPLOAD_STREAM_CONTENT_TYPE) {
        body = await readStreamedUpload(c, limits.jsonBytes ?? RPC_JSON_REQUEST_MAX_BYTES);
    } else if (c.req.path === TRANSPORT_ROUTES.upload || c.req.header('Content-Type')?.startsWith('multipart/form-data')) {
        const bytes = await readBody(c, limits.uploadBytes ?? RPC_UPLOAD_REQUEST_MAX_BYTES, 'rpc.maxUploadBytes');
        const headers = new Headers(c.req.raw.headers);
        headers.delete('Content-Length');
        const fields = await parseBody(new Request(c.req.url, { method: 'POST', headers, body: bytes }), { all: true });
        body = Object.create(null);
        for (const key of ['componentRouteId', 'pageRouteId', 'action', 'target', 'scopeKey']) {
            if (fields[key] !== undefined) {
                if (typeof fields[key] !== 'string') invalid(key);
                body[key] = fields[key];
            }
        }
        for (const key of ['state', 'payload', 'service', 'pageParams', 'targetPath']) {
            if (fields[key] !== undefined) {
                if (typeof fields[key] !== 'string') invalid(key);
                try { body[key] = JSON.parse(fields[key] as string); } catch { invalid(key); }
            }
        }
        if (body.payload === undefined) body.payload = [];
        body.payload = restoreFiles(body.payload, id => fields[id] instanceof File ? fields[id] : undefined);
    } else {
        const bytes = await readBody(c, limits.jsonBytes ?? RPC_JSON_REQUEST_MAX_BYTES, 'rpc.maxRequestBytes');
        body = JSON.parse(new TextDecoder().decode(bytes));
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('(root)');
    for (const key of ['componentRouteId', 'pageRouteId', 'action', 'target', 'scopeKey']) {
        if (body[key] !== undefined && (typeof body[key] !== 'string' || !body[key].trim())) invalid(key);
    }
    if (body.payload !== undefined && !Array.isArray(body.payload)) invalid('payload');
    for (const key of ['state', 'service', 'pageParams']) {
        if (body[key] !== undefined && (!body[key] || typeof body[key] !== 'object' || Array.isArray(body[key]))) invalid(key);
    }
    if (body.targetPath !== undefined && !(body.targetPath = __readRpcTargetSteps(body.targetPath))) invalid('targetPath');
    for (const key of ['state', 'payload', 'targetPath']) body[key] = __restoreWire(body[key]);
    c.set(BODY_KEY, body);
    return body;
}
