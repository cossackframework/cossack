import 'reflect-metadata';
import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientVisibleError } from '@cossackframework/core';
import { readRpcStream, RPC_STREAM_MAX_FRAME_BYTES } from '@cossackframework/core/internal';
import { createRpcStreamResponse } from '../src/transports/rpc-stream';

const local = new AsyncLocalStorage<string>();
afterEach(() => vi.restoreAllMocks());
async function collect(response: Response) {
    const frames = [];
    for await (const frame of readRpcStream(response)) frames.push(frame);
    return frames;
}
function create(result: AsyncIterable<unknown>, getState = () => ({ count: 0 }), cleanup = vi.fn(async () => {}), signal = new AbortController().signal) {
    return { response: createRpcStreamResponse({ result, getState, cleanup, signal, requestId: 'request-a' }), cleanup };
}

describe('response-local RPC streams', () => {
    it('preserves action context across pulls from different contexts and returns generator results', async () => {
        let count = 0;
        const scopes: Array<string | undefined> = [];
        const generator = async function* () {
            scopes.push(local.getStore());
            count++; yield 'first';
            await Promise.resolve();
            scopes.push(local.getStore());
            count++; yield 'second';
            return 'complete';
        };
        const { response, cleanup } = local.run('original', () => create(generator(), () => ({ count })));
        expect(count).toBe(0);
        const frames = await local.run('different', () => collect(response));
        expect(scopes).toEqual(['original', 'original']);
        expect(frames).toEqual([
            { v: 1, type: 'yield', requestId: 'request-a', value: 'first', state: { count: 1 } },
            { v: 1, type: 'yield', requestId: 'request-a', value: 'second', state: { count: 2 } },
            { v: 1, type: 'done', requestId: 'request-a', value: 'complete', state: { count: 2 } },
        ]);
        expect(cleanup).toHaveBeenCalledOnce();
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });
    it('does not pull another generator value until its reader asks', async () => {
        const steps = vi.fn();
        const { response } = create((async function* () { steps(); yield 1; steps(); yield 2; })());
        const reader = response.body!.getReader();
        expect(steps).not.toHaveBeenCalled();
        await reader.read();
        await Promise.resolve();
        expect(steps).toHaveBeenCalledOnce();
        await reader.cancel();
    });
    it('closes the generator and cleans up once in its captured context when cancelled', async () => {
        const closed = vi.fn();
        const cleanup = vi.fn(async () => { expect(local.getStore()).toBe('original'); });
        const { response } = local.run('original', () => create((async function* () {
            try { yield 1; yield 2; } finally { closed(local.getStore()); }
        })(), undefined, cleanup));
        const reader = response.body!.getReader();
        await reader.read();
        await local.run('different', () => reader.cancel());
        expect(closed).toHaveBeenCalledExactlyOnceWith('original');
        expect(cleanup).toHaveBeenCalledOnce();
    });
    it('handles request abortion while preserving cleanup context', async () => {
        const controller = new AbortController();
        const closed = vi.fn();
        const { response, cleanup } = create((async function* () { try { yield 1; yield 2; } finally { closed(); } })(), undefined, undefined, controller.signal);
        const reader = response.body!.getReader();
        await reader.read();
        controller.abort();
        await expect(reader.read()).rejects.toMatchObject({ code: 'COSSACK_RPC_CANCELLED' });
        await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce());
        expect(closed).toHaveBeenCalledOnce();
    });
    it.each([
        [new Error('database-password=secret'), 'COSSACK_RPC_INTERNAL_ERROR', 'Internal Server Error'],
        [new ClientVisibleError('Prompt is required'), 'COSSACK_RPC_CLIENT_ERROR', 'Prompt is required'],
    ])('sends correlated error frames with internal details redacted', async (error, code, message) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { response, cleanup } = create((async function* () { yield 'first'; throw error; })());
        expect((await collect(response)).at(-1)).toEqual({ v: 1, type: 'error', requestId: 'request-a', code, message });
        expect(cleanup).toHaveBeenCalledOnce();
    });
    it('logs the class, frames and causes of a stream failure, without their messages', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { response } = create((async function* () { throw new RangeError('PRIVATE_STREAM', { cause: new TypeError('PRIVATE_CAUSE') }); })());
        await collect(response);
        expect(logged).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ event: 'cossack.rpc.failure', stage: 'stream',
            error: { name: 'RangeError', stack: expect.stringMatching(/^at .*rpc-stream\.test\.ts/) }, causes: [expect.objectContaining({ name: 'TypeError' })] }));
        expect(JSON.stringify(logged.mock.calls)).not.toContain('PRIVATE_');
    });
    it('reports serialization failures and executes generator finally', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const closed = vi.fn();
        const { response, cleanup } = create((async function* () { try { yield () => {}; } finally { closed(); } })());
        expect(await collect(response)).toEqual([{ v: 1, type: 'error', requestId: 'request-a', code: 'COSSACK_RPC_SERIALIZATION_FAILED', message: 'Cannot serialize RPC data: unsupported value at value (function).' }]);
        expect(cleanup).toHaveBeenCalledOnce();
        expect(closed).toHaveBeenCalledOnce();
    });
    it('rejects values JSON would silently omit', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { response, cleanup } = create((async function* () { yield { nested: { cb: () => {} } }; })());
        expect((await collect(response)).at(-1)).toMatchObject({
            type: 'error', code: 'COSSACK_RPC_SERIALIZATION_FAILED',
            message: expect.stringContaining('value.nested.cb (function)'),
        });
        expect(cleanup).toHaveBeenCalledOnce();
    });
    it('bounds server frames and returns cleanup failures as errors, not successful completion', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const large = create((async function* () { yield 'x'.repeat(RPC_STREAM_MAX_FRAME_BYTES); })());
        expect((await collect(large.response)).at(-1)).toMatchObject({ type: 'error', code: 'COSSACK_RPC_STREAM_TOO_LARGE' });
        const failed = create((async function* () { return 42; })(), undefined, vi.fn(async () => { throw new Error('cleanup failed'); }));
        expect(await collect(failed.response)).toEqual([{ v: 1, type: 'error', requestId: 'request-a', code: 'COSSACK_RPC_INTERNAL_ERROR', message: 'Internal Server Error' }]);
        expect(failed.cleanup).toHaveBeenCalledOnce();
    });
});


it.each(['success', 'action-failure', 'cleanup-failure'] as const)('reports %s terminal evidence only after cleanup', async ending => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let cleaned = false, serialized = 0;
    const response = createRpcStreamResponse({requestId:'evidence-test',signal:new AbortController().signal,
        result:(async function* () { yield 1; if (ending === 'action-failure') throw new ClientVisibleError('private failure');
            return {toJSON(){serialized++;return 2;}}; })(), getState:()=>({count:1}),
        cleanup:async()=>{cleaned=true;if(ending==='cleanup-failure')throw new Error('private cleanup');},
        developmentTrace:(outcome,cleanup)=>{expect(cleaned).toBe(true);return JSON.stringify({outcome,cleanup});},
    });
    const frames = await collect(response);
    expect(frames[0].developmentTrace).toBeUndefined();
    expect(JSON.parse(String(frames.at(-1)!.developmentTrace))).toEqual({outcome:ending==='success'?'succeeded':'failed',cleanup:ending==='cleanup-failure'?'failed':'completed'});
    expect(frames.at(-1)!.type).toBe(ending==='success'?'done':'error');
    expect(serialized).toBe(ending==='action-failure'?0:1);
});
it('omits optional evidence rather than failing a terminal frame at the byte limit', async () => {
    const overhead = JSON.stringify({v:1,type:'done',requestId:'a',value:'',state:{}}).length;
    const value = 'x'.repeat(RPC_STREAM_MAX_FRAME_BYTES-overhead);
    const response=createRpcStreamResponse({requestId:'a',signal:new AbortController().signal,result:(async function*(){return value;})(),
        getState:()=>({}),cleanup:async()=>{},developmentTrace:()=>JSON.stringify({outcome:'succeeded'})});
    const frames=await collect(response);expect(frames).toHaveLength(1);expect(frames[0].type).toBe('done');
    expect(frames[0].developmentTrace).toBeUndefined();expect((frames[0] as any).value).toBe(value);
});
it('does not invent terminal evidence when the response consumer cancels', async () => {
    const evidence=vi.fn(()=> '{}'), cleanup=vi.fn(async()=>{});
    const response=createRpcStreamResponse({requestId:'a',signal:new AbortController().signal,result:(async function*(){yield 1;return 2;})(),
        getState:()=>({}),cleanup,developmentTrace:evidence});
    const reader=response.body!.getReader();await reader.read();await reader.cancel();reader.releaseLock();
    expect(cleanup).toHaveBeenCalledTimes(1);expect(evidence).not.toHaveBeenCalled();
});
