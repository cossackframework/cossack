import { RpcError } from './rpc-stream';

/** Names the client files that a server serves. Pages carry it in `data-build` of the state element. */
export const CLIENT_BUILD_HEADER = 'X-Cossack-Client-Build';

let outdated = false;

const ownBuild = () => typeof document === 'undefined' ? undefined : document.getElementById('cossack-state')?.dataset.build;

/** Compares the build in an answer of the server with the build of this tab. */
export function __reportClientBuild(build: string | null | undefined): void {
    const own = ownBuild();
    if (outdated || !build || !own || build === own) return;
    outdated = true;
    document.dispatchEvent(new CustomEvent('cossack:new-version', { bubbles: true }));
}

const UNKNOWN_TARGET = new Set(['COSSACK_RPC_NOT_FOUND', 'COSSACK_RPC_FORBIDDEN']);

/** After a deployment, an open tab can call a page or a method that the server no longer has. */
export function explainOutdatedClient(error: unknown): unknown {
    if (!outdated || !(error instanceof RpcError) || !UNKNOWN_TARGET.has(error.code)) return error;
    return new RpcError('COSSACK_CLIENT_OUTDATED', 'The application has a new version. Load the page again.',
        { cause: error, requestId: error.requestId });
}

export const __isClientOutdated = (): boolean => outdated;
