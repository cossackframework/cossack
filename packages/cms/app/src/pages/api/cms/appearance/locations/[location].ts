import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { menuLocationAssign } from '#app/cms/manage';

export const PATCH = (c: Context) => answer(c, body => menuLocationAssign(c, c.req.param('location') ?? '', body), { write: true });
