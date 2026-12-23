import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { entryUnpublish } from '#app/cms/manage';

export const POST = (c: Context) => answer(c, body => entryUnpublish(c, c.req.param('collection') ?? '', c.req.param('entry') ?? '', body), { write: true });
