import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { userPrincipal } from '@cossackframework/cms';

vi.mock('virtual:cossack-plugins', () => ({ default: [] }));
vi.stubGlobal('config', () => '/auth/login');
vi.mock('../src/services/users', () => ({ getUser: async (id: string) => ({ id, roles: [{ permissions: ['cms/posts:create'] }] }) }));
vi.mock('../src/cms/content-api', () => ({ writeAllowed: () => null, writeBody: async () => ({ meta: {} }), apiError: () => new Response(null, { status: 500 }) }));
vi.mock('../src/cms/content', () => ({ groupsView: async () => ({ fields: [] }), metaInput: () => ({ errors: {}, meta: {} }), metaValues: () => ({}) }));

const { POST } = await import('../src/pages/api/cms/users/[id]/meta');

function post(permissions: string[]) {
    const server = new Hono();
    server.use('*', async (c, next) => {
        c.set('principal' as never, userPrincipal('manager', ['editor'], permissions) as never);
        c.set('cms' as never, { users: { update: async () => undefined, get: async () => ({ meta: {} }) } } as never);
        await next();
    });
    server.post('/users/:id/meta', POST);
    return server.request('/users/author/meta', { method: 'POST' });
}

describe('user meta API', () => {
    it('accepts an application password of someone who may change the account', async () => {
        const response = await post(['cms:users', 'cms/*']);
        expect(response.status).toBe(200);
    });

    it('still refuses a token whose holder is weaker than the account', async () => {
        const response = await post(['cms:users']);
        expect(response.status).toBe(404);
    });
});
