import { defineApi } from '@cossackframework/framework/api';
import { recoverAccount, RecoveryError } from '#app/cms/recovery';
import { cappedRequest } from '#app/cms/content-api';

const RECOVERY_MAX_BYTES = 4 * 1024;

export const POST = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const authorization = c.req.header('authorization') ?? '';
    const code = /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim();
    let body: { email?: unknown; secondFactors?: unknown } = {};
    const request = await cappedRequest(c, RECOVERY_MAX_BYTES);
    if (!request) return c.json({ error: 'The request body is too large.', code: 'CMS_LIMIT' }, 413);
    try { body = await request.json(); } catch { return c.json({ error: 'Send a JSON body: { "email": "…" }.', code: 'CMS_VALIDATION' }, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Send a JSON body: { "email": "…" }.', code: 'CMS_VALIDATION' }, 400);
    try {
        const result = await recoverAccount(c, { code, email: body.email, secondFactors: body.secondFactors });
        return c.json(result, 200, { 'cache-control': 'no-store' });
    } catch (error) {
        if (error instanceof RecoveryError) return c.json({ error: error.message, code: error.code }, error.status, { 'cache-control': 'no-store' });
        throw error;
    }
} });
