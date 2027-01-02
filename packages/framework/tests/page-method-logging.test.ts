import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { Cossack } from '@cossackframework/core';
import { createPageMethodHandler } from '../src/page-method';

const { rateLimit } = vi.hoisted(() => ({ rateLimit: vi.fn(async () => null) }));
vi.mock('@cossackframework/core/internal', async importOriginal => ({
    ...await importOriginal<typeof import('@cossackframework/core/internal')>(), enforceMethodRateLimit: rateLimit,
}));
beforeEach(() => { vi.stubEnv('DEV', false); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); rateLimit.mockReset(); rateLimit.mockResolvedValue(null); });

it.each(['authorize', 'handler', 'nothing'] as const)('redacts page method %s failures and correlates a safe response', async stage => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const crash = () => { throw Object.assign(new Error('private-error-sentinel'), { token: 'private-property-sentinel' }); };
    class Api extends Cossack { async post() { if (stage === 'handler') crash(); } }
    if (stage === 'authorize') rateLimit.mockImplementation(async () => crash());
    const app = new Hono<{ Variables: { 'cossack.configContext': { runtime: 'node' } } }>();
    app.use('*', async (c, next) => { c.set('cossack.configContext', { runtime: 'node' }); await next(); });
    app.post('/items/:id', createPageMethodHandler(Api, 'post'));
    const response = await app.request('/items/private-path-sentinel?token=private-query-sentinel', { method: 'POST', headers: { Authorization: 'Bearer private-header-sentinel' } });
    expect(response.status).toBe(500);
    const body = await response.json() as { requestId: string };
    expect(body).toEqual({ error: 'Internal Server Error', code: 'COSSACK_API_INTERNAL', requestId: expect.any(String) });
    expect(response.headers.get('X-Cossack-Request-Id')).toBe(body.requestId);
    expect(logged).toHaveBeenCalledOnce();
    expect(logged.mock.calls[0]).toHaveLength(1);
    expect(logged.mock.calls[0][0]).toMatchObject({ event: 'cossack.api.failure', route: '/items/:id', action: 'post', runtime: 'node',
        stage: stage === 'authorize' ? 'authorize' : 'handler', code: 'COSSACK_API_INTERNAL', requestId: body.requestId, durationMs: expect.any(Number) });
    expect(logged.mock.calls[0][0].durationMs).toBeGreaterThanOrEqual(0);
    const serialized = JSON.stringify([body, logged.mock.calls]);
    for (const value of ['private-error-sentinel', 'private-property-sentinel', 'private-path-sentinel', 'private-query-sentinel', 'private-header-sentinel']) expect(serialized).not.toContain(value);
});

it('preserves controlled HTTP exceptions without emitting an internal failure event', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    class Api extends Cossack { async post() { throw new HTTPException(409, { message: 'Conflict' }); } }
    const app = new Hono(); app.post('/items/:id', createPageMethodHandler(Api, 'post'));
    const response = await app.request('/items/a', { method: 'POST' });
    expect(response.status).toBe(409); expect(await response.text()).toBe('Conflict');
    expect(response.headers.get('X-Cossack-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(logged).not.toHaveBeenCalled();
});

it('restores the managed correlation header when a failing method changes it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    class Api extends Cossack { async post() {
        this.c.header('X-Cossack-Request-Id', 'private-application-header');
        throw Error('private-application-error');
    } }
    const app = new Hono(); app.post('/items/:id', createPageMethodHandler(Api, 'post'));
    const response = await app.request('/items/a', { method: 'POST' }); const body = await response.json() as { requestId: string };
    expect(response.status).toBe(500);
    expect(response.headers.get('X-Cossack-Request-Id')).toBe(body.requestId);
    expect(logged.mock.calls[0][0].requestId).toBe(body.requestId);
    expect(JSON.stringify([body, logged.mock.calls])).not.toContain('private-application');
});

it('keys page method rate limits by route template, not the concrete path', async () => {
    class Api extends Cossack { async post() { return new Response('ok'); } }
    const app = new Hono(); app.post('/items/:id', createPageMethodHandler(Api, 'post'));
    await app.request('/items/1', { method: 'POST' });
    await app.request('/items/2', { method: 'POST' });
    expect(rateLimit.mock.calls.map(call => (call as unknown[])[3])).toEqual(['api:POST:/items/:id', 'api:POST:/items/:id']);
});
