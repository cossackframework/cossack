import { defineApi } from '@cossackframework/framework/api';
import { apiError, writeAllowed } from '#app/cms/content-api';
import { importEntries, importItems } from '#app/cms/content';

export const POST = defineApi({ timeoutMs: Infinity, maxBodyBytes: Infinity, handler: async ({ c }) => {
    const refused = writeAllowed(c);
    if (refused) return refused;
    let parsed: unknown;
    try { parsed = await c.req.json(); } catch { return c.json({ error: 'Send JSON.', code: 'CMS_VALIDATION' }, 400); }
    const items = importItems(parsed);
    if (typeof items === 'string') return c.json({ error: items, code: 'CMS_VALIDATION' }, 400);
    try {
        const report = await importEntries(c.get('cms'), c.req.param('collection') ?? '', items, c.get('principal'));
        c.header('cache-control', 'no-store');
        return c.json(report);
    } catch (error) { return apiError(c, error); }
} });
