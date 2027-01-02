import { defineApi } from '@cossackframework/framework/api';
import { writeAllowed, writeBody } from '#app/cms/content-api';

const KEY = '_recent_blocks';
const MOST = 6;

function recent(meta: { readonly [field: string]: unknown } | undefined): string[] {
    const value = meta?.[KEY];
    return Array.isArray(value) ? value.filter((type): type is string => typeof type === 'string').slice(0, MOST) : [];
}

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const principal = c.get('principal');
    if (principal?.kind !== 'user') return c.json({ types: [] });
    const user = await c.get('cms').users.get(principal.id);
    return c.json({ types: recent(user?.meta) }, 200, { 'cache-control': 'private, no-store' });
} });

export const POST = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const refused = writeAllowed(c);
    if (refused) return refused;
    const body = await writeBody(c);
    if (body instanceof Response) return body;
    const cms = c.get('cms');
    const type = typeof body.type === 'string' ? body.type : '';
    if (!cms.blocks.types.has(type)) return c.json({ error: 'Not a block type.', code: 'CMS_VALIDATION' }, 422);
    const principal = c.get('principal');
    if (principal.kind !== 'user') return c.json({ error: 'Sign in first.', code: 'CMS_UNAUTHENTICATED' }, 401);
    const id = principal.id;
    const user = await cms.users.get(id);
    const types = [type, ...recent(user?.meta).filter(entry => entry !== type)].slice(0, MOST);
    await cms.users.setSystemMeta(id, KEY, types);
    return c.json({ types });
} });
