import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { commentDelete, commentModerate } from '#app/cms/manage';

export const PATCH = (c: Context) => answer(c, body => commentModerate(c, c.req.param('id') ?? '', body), { write: true });

export const DELETE = (c: Context) => answer(c, () => commentDelete(c, c.req.param('id') ?? ''), { write: true });
