import { userOfPrincipal } from '#app/cms/actor';
import type { Context } from 'hono';
import { hasPermission, PERMISSIONS } from '@cossackframework/cms';
import { apiError, writeAllowed, writeBody } from '#app/cms/content-api';
import { groupsView, metaInput, metaValues } from '#app/cms/content';
import { canManageUser } from '#app/services/rbac';
import { getUser } from '#app/services/users';
import type { PublicUser } from '#app/auth';
import type { Principal } from '@cossackframework/cms';
import { defineApi } from '@cossackframework/framework/api';

function actorOf(c: Context): PublicUser | undefined {
    const user = c.get('user') as PublicUser | undefined;
    if (user) return user;
    const principal = c.get('principal') as Principal | undefined;
    return principal?.kind === 'user' ? userOfPrincipal(principal) : undefined;
}

export const POST = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const refused = writeAllowed(c);
    if (refused) return refused;
    if (!hasPermission(c.get('principal'), PERMISSIONS.manageUsers)) return c.json({ error: 'Not allowed to change users.', code: 'CMS_FORBIDDEN' }, 403);
    const id = c.req.param('id') ?? '';
    const target = await getUser(id);
    if (!target || !canManageUser(actorOf(c), target)) return c.json({ error: 'This user does not exist.', code: 'CMS_NOT_FOUND' }, 404);
    const body = await writeBody(c);
    if (body instanceof Response) return body;
    const cms = c.get('cms');
    const { fields } = await groupsView(cms, { kind: 'users' });
    const converted = metaInput(fields, body.meta && typeof body.meta === 'object' ? body.meta as Record<string, unknown> : {});
    if (Object.keys(converted.errors).length) return c.json({ error: 'Some fields are invalid.', code: 'CMS_VALIDATION', fields: converted.errors }, 422);
    try {
        await cms.users.update(id, { meta: converted.meta }, { principal: c.get('principal') });
        return c.json({ values: metaValues(fields, (await cms.users.get(id))?.meta ?? {}) });
    } catch (error) { return apiError(c, error); }
} });
