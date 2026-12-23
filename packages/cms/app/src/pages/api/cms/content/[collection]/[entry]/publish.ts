import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { entryPublish } from '#app/cms/manage';

export const POST = (c: Context) => answer(c, body => entryPublish(c, c.req.param('collection') ?? '', c.req.param('entry') ?? '', body), { write: true });
