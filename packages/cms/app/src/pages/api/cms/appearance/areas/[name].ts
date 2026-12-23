import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { areaRead, areaReset, areaUpdate } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => areaRead(c, c.req.param('name') ?? ''));

export const PUT = (c: Context) => answer(c, body => areaUpdate(c, c.req.param('name') ?? '', body), { write: true });

export const DELETE = (c: Context) => answer(c, () => areaReset(c, c.req.param('name') ?? ''), { write: true });
