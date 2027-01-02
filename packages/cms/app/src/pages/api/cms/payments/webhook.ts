import { isCmsError } from '@cossackframework/cms';
import { defineApi } from '@cossackframework/framework/api';
import { cappedRequest } from '#app/cms/content-api';

const WEBHOOK_MAX_BYTES = 1024 * 1024;

/** The 503 answer makes the provider send the event again. */
export const POST = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const cms = c.get('cms');
    if (!cms.payments.provider) return c.json({ error: 'The application has no payments provider.', code: 'CMS_UNAVAILABLE' }, 404);
    const request = await cappedRequest(c, WEBHOOK_MAX_BYTES);
    if (!request) return c.json({ error: 'The webhook body is too large.', code: 'CMS_LIMIT' }, 413);
    try {
        const event = await cms.payments.receive(request);
        return c.json(event ? { received: true, eventId: event.eventId, type: event.type } : { received: true, ignored: true }, 200, { 'cache-control': 'no-store' });
    } catch (error) {
        if (isCmsError(error, 'CMS_UNAVAILABLE')) return c.json({ error: error.message, code: error.code }, 503, { 'retry-after': '60' });
        if (isCmsError(error)) return c.json({ error: error.message, code: error.code }, 400);
        throw error;
    }
} });
