import { RpcError } from './rpc-stream';
import { isLeavingPage, watchPageExit } from './page-exit';

export function leavingPageCancellation(requestId: string | undefined, cause?: unknown): RpcError {
    return new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled because the page is leaving.', { requestId, cause });
}

export function awaitRpcResponse(
    request: Promise<Response>,
    signal: AbortSignal,
    getRequestId: () => string,
): Promise<Response> {
    watchPageExit();
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = () => { settled = true; signal.removeEventListener('abort', abort); };
        const abort = () => {
            if (settled) return;
            finish();
            reject(new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId: getRequestId() }));
        };
        // Release the body of a response that arrives after the call was cancelled.
        void request.then(response => {
            if (settled) { void response.body?.cancel().catch(() => {}); return; }
            finish(); resolve(response);
        }, error => {
            if (settled) return;
            finish();
            reject(!(error instanceof RpcError) && isLeavingPage() ? leavingPageCancellation(getRequestId(), error) : error);
        });
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
    });
}
