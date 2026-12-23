import { collectServerMethodMetadata } from './server-method-metadata';
import { RpcError } from './rpc-stream';
import { formatBytes } from './call-state';

/** The file of an `@Server({ upload })` method. The browser passes a `File`. */
export interface UploadStream {
    /** The browser sends it. Do not use it as a storage path. */
    readonly name: string;
    /** The browser sends it, so check the bytes. */
    readonly type: string;
    /** Bytes. `stream()` fails when the request has more or fewer. */
    readonly size: number;
    /** Call it once. */
    stream(): ReadableStream<Uint8Array>;
}

export interface ServerUploadOptions {
    /** Bytes. */
    maxBytes: number;
}

/** One line of JSON, a newline, then the bytes of the file. */
export const RPC_UPLOAD_STREAM_CONTENT_TYPE = 'application/vnd.cossack.upload';

export const UPLOAD_STREAM_BRAND = /* @__PURE__ */ Symbol.for('cossack:upload-stream:v1');

export function isUploadStream(value: unknown): value is UploadStream {
    return value !== null && typeof value === 'object' && (value as Record<symbol, unknown>)[UPLOAD_STREAM_BRAND] === true;
}

export function validateServerUpload(value: unknown): ServerUploadOptions | undefined {
    if (value === undefined) return undefined;
    const maxBytes = (value as Partial<ServerUploadOptions> | null)?.maxBytes;
    if (typeof maxBytes !== 'number' || !Number.isSafeInteger(maxBytes) || maxBytes < 1) {
        throw new RangeError('[Cossack] Server method upload.maxBytes must be a positive integer of bytes.');
    }
    return { maxBytes };
}

export function serverMethodUploadLimit(constructor: unknown, action: string): number | undefined {
    return (collectServerMethodMetadata(constructor)[action]?.upload as ServerUploadOptions | undefined)?.maxBytes;
}

export function uploadTooLarge(size: number, limit: number): RpcError {
    return new RpcError('COSSACK_RPC_UPLOAD_TOO_LARGE',
        `The file of ${formatBytes(size)} is over the ${formatBytes(limit)} limit of this upload (upload.maxBytes).`, { status: 413 });
}

export function rpcUploadStreamBody(action: string, call: Record<string, unknown>, files: ReadonlyMap<string, File>, maxBytes: number): { body: Blob; callBytes: number } {
    const file = files.get('file_0');
    if (!file || files.size !== 1) {
        throw new RpcError('COSSACK_RPC_REQUEST_INVALID', `'${action}' streams its upload: pass it exactly one File.`);
    }
    if (file.size > maxBytes) throw uploadTooLarge(file.size, maxBytes);
    const line = new TextEncoder().encode(`${JSON.stringify({ ...call, file: { name: file.name, type: file.type, size: file.size } })}\n`);
    return { body: new Blob([line, file], { type: RPC_UPLOAD_STREAM_CONTENT_TYPE }), callBytes: line.byteLength };
}
