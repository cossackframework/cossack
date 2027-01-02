import { SUBMISSION_STATUSES, type SubmissionStatus } from '@cossackframework/cms/internal';
import { defineApi } from '@cossackframework/framework/api';
import { apiError } from '#app/cms/content-api';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const cms = c.get('cms');
    try {
        const form = await cms.forms.get(c.req.param('slug') ?? '');
        if (!form) return c.json({ error: 'This form does not exist.', code: 'CMS_NOT_FOUND' }, 404);
        const status = c.req.query('status');
        const limit = Math.min(Math.max(Number.parseInt(c.req.query('limit') ?? '50', 10) || 50, 1), 100);
        const page = await cms.forms.list(form, {
            ...(status && (SUBMISSION_STATUSES as readonly string[]).includes(status) ? { status: status as SubmissionStatus } : {}),
            ...(c.req.query('q') ? { search: c.req.query('q') } : {}), ...(c.req.query('after') ? { after: c.req.query('after') } : {}), limit,
        }, c.get('principal'));
        c.header('cache-control', 'private, no-store');
        return c.json({ items: page.items, ...(page.next ? { next: page.next } : {}) });
    } catch (error) { return apiError(c, error); }
} });
