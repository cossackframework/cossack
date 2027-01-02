import { defineApi } from '@cossackframework/framework/api';
import { recoverAccount } from '#app/auth';

/** Needs `Authorization: Bearer <RECOVERY_CODE>`. Without RECOVERY_CODE it answers 403. */
export const POST = defineApi({ maxBodyBytes: 4096, handler: async ({ c }) => {
    const code = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1]?.trim();
    let body: { email?: unknown; secondFactors?: unknown };
    try { body = await c.req.json(); } catch { return c.json({ error: 'Send a JSON body: { "email": "…" }.' }, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Send a JSON body: { "email": "…" }.' }, 400);
    const result = await recoverAccount(code, body.email, body.secondFactors === true);
    return 'error' in result
        ? c.json({ error: result.error }, result.status, { 'cache-control': 'no-store' })
        : c.json(result, 200, { 'cache-control': 'no-store' });
} });
