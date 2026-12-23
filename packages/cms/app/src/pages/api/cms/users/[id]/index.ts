import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { userDelete, userGet, userUpdate } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => userGet(c, c.req.param('id') ?? ''));

export const PATCH = (c: Context) => answer(c, body => userUpdate(c, c.req.param('id') ?? '', body), { write: true });

export const DELETE = (c: Context) => answer(c, () => userDelete(c, c.req.param('id') ?? ''), { write: true });
