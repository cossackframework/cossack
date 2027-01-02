import { defineApi } from '@cossackframework/framework/api';
import { clearDevMail, devMail, devMailOpen } from '#app/cms/dev-mail';

/** Development only. */
export const GET = defineApi({ handler: ({ c }) => {
    if (!devMailOpen(c, (c.env as { APP_URL?: string }).APP_URL)) return c.json({ error: 'Not found.', code: 'CMS_NOT_FOUND' }, 404);
    return c.json({ mail: devMail(c.req.query('to')) }, 200, { 'cache-control': 'no-store' });
} });

export const DELETE = defineApi({ handler: ({ c }) => {
    if (!devMailOpen(c, (c.env as { APP_URL?: string }).APP_URL)) return c.json({ error: 'Not found.', code: 'CMS_NOT_FOUND' }, 404);
    clearDevMail();
    return c.body(null, 204);
} });
