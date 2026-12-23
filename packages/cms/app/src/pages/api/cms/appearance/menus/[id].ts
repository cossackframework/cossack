import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { menuDelete, menuRead, menuUpdate } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => menuRead(c, c.req.param('id') ?? ''));

export const PATCH = (c: Context) => answer(c, body => menuUpdate(c, c.req.param('id') ?? '', body), { write: true });

export const DELETE = (c: Context) => answer(c, () => menuDelete(c, c.req.param('id') ?? ''), { write: true });
