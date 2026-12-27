import { RpcError, type UploadStream } from '@cossackframework/core';
import { UPLOAD_STREAM_BRAND } from '@cossackframework/core/internal';
import type { Context } from 'hono';
import { discardRequestBody } from '../request-body.js';

const UPLOAD_KEY = 'cossack:rpc-upload';
const NEWLINE = 0x0a;

export class RequestUpload implements UploadStream {
    readonly [UPLOAD_STREAM_BRAND] = true;
    readonly name: string;
    readonly type: string;
    readonly size: number;
    #reader: ReadableStreamDefaultReader<Uint8Array>;
    #buffered: Uint8Array | undefined;
    #started = false;
    #closed = false;
    #retained = false;

    constructor(file: { name: string; type: string; size: number }, reader: ReadableStreamDefaultReader<Uint8Array>, buffered: Uint8Array) {
        this.name = file.name;
        this.type = file.type;
        this.size = file.size;
        this.#reader = reader;
        this.#buffered = buffered.byteLength ? buffered : undefined;
    }

    stream(): ReadableStream<Uint8Array> {
        if (this.#started) throw new Error('[Cossack] The upload was already read: call stream() once.');
        this.#started = true;
        let received = 0;
        return new ReadableStream<Uint8Array>({
            pull: async controller => {
                if (received === this.size) { controller.close(); return; }
                const chunk = await this.#read();
                received += chunk?.byteLength ?? 0;
                if (!chunk || received > this.size) {
                    throw new RpcError('COSSACK_RPC_REQUEST_INVALID', `The upload does not carry the ${this.size} bytes it declared.`);
                }
                controller.enqueue(chunk);
                if (received === this.size) controller.close();
            },
        }, { highWaterMark: 0 });
    }

    async #read(): Promise<Uint8Array | undefined> {
        if (this.#closed) throw new Error('[Cossack] The upload is closed: read it before its server method finishes.');
        const buffered = this.#buffered;
        if (buffered) { this.#buffered = undefined; return buffered; }
        while (true) {
            const next = await this.#reader.read();
            if (next.done) return undefined;
            if (next.value.byteLength) return next.value;
        }
    }

    retain(): void { this.#retained = true; }
    get retained(): boolean { return this.#retained; }

    close(): void {
        if (this.#closed) return;
        this.#closed = true;
        // workerd does not release a reader with a pending read, so cancel the body.
        try { this.#reader.releaseLock(); }
        catch { void this.#reader.cancel().catch(() => {}); }
    }

    async finish(request: Request, discardLimit: number): Promise<void> {
        if (!this.#retained) return;
        this.close();
        await discardRequestBody(request, discardLimit);
    }
}

export const setRequestUpload = (c: Context, upload: RequestUpload): void => { c.set(UPLOAD_KEY, upload); };
export const getRequestUpload = (c: Context): RequestUpload | undefined => c.get(UPLOAD_KEY) as RequestUpload | undefined;

export async function readUploadCall(body: ReadableStream<Uint8Array>, limit: number, tooLarge: () => Error):
    Promise<{ call: string; reader: ReadableStreamDefaultReader<Uint8Array>; rest: Uint8Array }> {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let call = '';
    let size = 0;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) throw new RpcError('COSSACK_RPC_REQUEST_INVALID', 'Invalid RPC request at (root).');
            const end = next.value.indexOf(NEWLINE);
            const part = end < 0 ? next.value : next.value.subarray(0, end);
            size += part.byteLength;
            if (size > limit) throw tooLarge();
            call += decoder.decode(part, { stream: end < 0 });
            if (end >= 0) return { call, reader, rest: next.value.subarray(end + 1) };
        }
    } catch (error) {
        reader.releaseLock();
        throw error;
    }
}
