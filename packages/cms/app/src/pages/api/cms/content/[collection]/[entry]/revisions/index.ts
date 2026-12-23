import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { entryRevisions } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => entryRevisions(c, c.req.param('collection') ?? '', c.req.param('entry') ?? '', c.req.query()));
