// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => { vi.resetModules(); document.head.innerHTML = '<script id="cossack-state" data-build="old" type="application/json">{}</script>'; });

it('says that the tab is outdated when the server no longer has the target', async () => {
    const { __reportClientBuild, explainOutdatedClient } = await import('../src/shared/client-build');
    const { RpcError } = await import('../src/shared/rpc-stream');
    const missing = new RpcError('COSSACK_RPC_NOT_FOUND', 'missing', { requestId: 'r1' });
    expect(explainOutdatedClient(missing)).toBe(missing);
    __reportClientBuild('new');
    expect(explainOutdatedClient(missing)).toMatchObject({ code: 'COSSACK_CLIENT_OUTDATED', requestId: 'r1', cause: missing });
    const other = new RpcError('COSSACK_RPC_CLIENT_ERROR', 'no stock');
    expect(explainOutdatedClient(other)).toBe(other);
});
