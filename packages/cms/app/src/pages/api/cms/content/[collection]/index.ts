import type { Context } from 'hono';
import { answer, apiHeaders } from '#app/cms/content-api';
import { entriesList, entryCreate } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, async () => {
    const page = await entriesList(c, c.req.param('collection') ?? '', c.req.query());
    apiHeaders(c);
    return page;
});

export const POST = (c: Context) => answer(c, body => entryCreate(c, c.req.param('collection') ?? '', body), { write: true, status: 201 });
