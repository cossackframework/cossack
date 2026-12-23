import { collectServerMethodMetadata } from './server-method-metadata';
import { RpcError } from './rpc-stream';
import { formatBytes } from './call-state';

/**
 * The file of a method declared `@Server({ upload: { maxBytes } })`. The server reads it from
 * the request as the method consumes `stream()`; it is never held in memory as a whole. A
 * browser `File` satisfies this type, so the client passes the file it has.
 */
export interface UploadStream {
    /** The file name the browser sent. Client input: never a storage path. */
    readonly name: string;
    /** The media type the browser declared, or an empty string. Client input: check the bytes. */
    readonly type: string;
    /** The file's exact size: `stream()` fails when the request carries more or fewer bytes. */
    readonly size: number;
    /** The file's bytes, with backpressure to the sender. Call it once. */
    stream(): ReadableStream<Uint8Array>;
}

export interface ServerUploadOptions {
    /** The largest file the method takes, in bytes. */
    maxBytes: number;
}

/**
 * The request body of a streamed upload: one line of JSON (the call, as `/crpc` receives it,
 * and `file`: the name, type and size), a newline, then the bytes of the file. JSON text has
 * no raw newline, so the first one ends the call.
 */
export const RPC_UPLOAD_STREAM_CONTENT_TYPE = 'application/vnd.cossack.upload';

/** @internal Marks the server's `UploadStream` for `input.upload()`. */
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

/** The `upload.maxBytes` a class's server method declares; undefined when it takes no streamed file. */
export function serverMethodUploadLimit(constructor: unknown, action: string): number | undefined {
    return (collectServerMethodMetadata(constructor)[action]?.upload as ServerUploadOptions | undefined)?.maxBytes;
}

export function uploadTooLarge(size: number, limit: number): RpcError {
    return new RpcError('COSSACK_RPC_UPLOAD_TOO_LARGE',
        `The file of ${formatBytes(size)} is over the ${formatBytes(limit)} limit of this upload (upload.maxBytes).`, { status: 413 });
}

/**
 * The request body of a call to an `upload` method. The browser reads the file from disk as it
 * sends it. Fails before the request for a call without exactly one file, or a file over the limit.
 */
export function rpcUploadStreamBody(action: string, call: Record<string, unknown>, files: ReadonlyMap<string, File>, maxBytes: number): { body: Blob; callBytes: number } {
    const file = files.get('file_0');
    if (!file || files.size !== 1) {
        throw new RpcError('COSSACK_RPC_REQUEST_INVALID', `'${action}' streams its upload: pass it exactly one File.`);
    }
    if (file.size > maxBytes) throw uploadTooLarge(file.size, maxBytes);
    const line = new TextEncoder().encode(`${JSON.stringify({ ...call, file: { name: file.name, type: file.type, size: file.size } })}\n`);
    return { body: new Blob([line, file], { type: RPC_UPLOAD_STREAM_CONTENT_TYPE }), callBytes: line.byteLength };
}
