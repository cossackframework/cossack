import type { Context } from 'hono';
import { answer, apiHeaders } from '#app/cms/content-api';
import { siteSearch } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, async () => {
    const found = await siteSearch(c, c.req.query());
    apiHeaders(c);
    return found;
});
