import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { entryRestore } from '#app/cms/manage';

export const POST = (c: Context) => answer(c, body => entryRestore(c, c.req.param('collection') ?? '', c.req.param('entry') ?? '', Number(c.req.param('revision')), body.rev), { write: true });
