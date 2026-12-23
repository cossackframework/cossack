import type { Context } from 'hono';
import { RpcError } from './rpc-stream';

export const RESPONSE_HEADER_STATE_KEY = 'cossack:response-header-state';
export interface ResponseHeaderState { committed: boolean }

export function assertResponseHeadersMutable(context: Context, operation = 'change response headers'): void {
    const state = context.get(RESPONSE_HEADER_STATE_KEY) as ResponseHeaderState | undefined;
    if (state?.committed) throw new RpcError('COSSACK_RESPONSE_HEADERS_COMMITTED',
        `Cannot ${operation} after response headers are finalized. Perform this operation before returning a streamed response.`);
}

let requestContextGetter: (() => Context | undefined) | null = null;

export function setRequestContextGetter(
    getter: (() => Context | undefined) | null,
): (() => Context | undefined) | null {
    const previous = requestContextGetter;
    requestContextGetter = getter;
    return previous;
}

/** The Hono context of the current request, or undefined outside a request. */
export function getRequestContext(): Context | undefined {
    if (requestContextGetter) return requestContextGetter();
    return undefined;
}

export function __resetRequestContextForTests(): void {
    requestContextGetter = null;
}
