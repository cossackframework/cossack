import { handleMcp } from '@cossackframework/framework/mcp';
import { defineApi } from '@cossackframework/framework/api';
import { cmsTools, siteInstructions, toolError } from '#app/cms/mcp-tools';

const UNAUTHENTICATED = { error: 'Send an application password: Authorization: Bearer cms_… (Profile → Application passwords, or cossack cms login).', code: 'CMS_UNAUTHENTICATED' };

export const POST = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    if (c.get('principal').kind !== 'user' || !c.get('cms.token')) return c.json(UNAUTHENTICATED, 401, { 'www-authenticate': 'Bearer realm="cossack-cms"' });
    return handleMcp(c.req.raw, {
        name: 'cossack-cms', version: '1', instructions: await siteInstructions(c),
        tools: cmsTools, context: { c }, readOnly: c.get('cms.tokenScope') === 'read', toolError,
    });
} });

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    if (c.get('principal').kind !== 'user' || !c.get('cms.token')) return c.json(UNAUTHENTICATED, 401, { 'www-authenticate': 'Bearer realm="cossack-cms"' });
    return handleMcp(c.req.raw, { name: 'cossack-cms', version: '1', tools: [], context: { c } });
} });

export const DELETE = GET;
