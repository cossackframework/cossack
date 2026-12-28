export async function readBoundedBody(
    body: ReadableStream<Uint8Array>,
    limit: number,
    tooLarge: () => Error,
    read: (reader: ReadableStreamDefaultReader<Uint8Array>) => Promise<ReadableStreamReadResult<Uint8Array>> = reader => reader.read(),
): Promise<Uint8Array<ArrayBuffer>> {
    const reader = body.getReader();
    let size = 0;
    let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(Math.min(4096, limit));
    let ended = false;
    try {
        while (true) {
            const next = await read(reader);
            if (next.done) { ended = true; break; }
            size += next.value.byteLength;
            if (size > limit) throw tooLarge();
            if (size > bytes.length) {
                const grown = new Uint8Array(Math.min(limit, Math.max(size, bytes.length * 2)));
                grown.set(bytes); bytes = grown;
            }
            bytes.set(next.value, size - next.value.byteLength);
        }
        return bytes.subarray(0, size);
    } finally {
        if (!ended) await settleCancel(reader.cancel());
        reader.releaseLock();
    }
}

/** On Workers, a body that is still being cancelled after the response raises an uncaught error. */
export async function settleCancel(cancellation: Promise<unknown>, timeoutMs = 1000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
        cancellation.catch(() => {}),
        new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
    clearTimeout(timer);
}

/** On Workers, cancelling an unread body breaks the next request on the connection, so read it. */
export async function discardRequestBody(request: Request, limit: number, timeoutMs = DISCARD_TIMEOUT_MS): Promise<void> {
    if (!request.body || request.body.locked) return;
    const reader = request.body.getReader();
    let size = 0;
    // A client that sends very slowly holds the response open without this limit.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
    try {
        while (true) {
            const next = await Promise.race([reader.read(), deadline]);
            if (next === 'timeout') break;
            if (next.done) return;
            size += next.value.byteLength;
            if (size > limit) break;
        }
    } catch {
        return;
    } finally {
        clearTimeout(timer);
        await settleCancel(reader.cancel());
        reader.releaseLock();
    }
}

export const DISCARD_TIMEOUT_MS = 5000;

export function declaredLengthExceeds(headers: Headers, limit: number): boolean {
    const declared = headers.get('Content-Length')?.trim();
    return declared !== undefined && /^\d+$/.test(declared) && Number(declared) > limit;
}
