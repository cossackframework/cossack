import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { termDelete, termRead, termUpdate } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => termRead(c, c.req.param('taxonomy') ?? '', c.req.param('id') ?? ''));

export const PATCH = (c: Context) => answer(c, body => termUpdate(c, c.req.param('taxonomy') ?? '', c.req.param('id') ?? '', body), { write: true });

export const DELETE = (c: Context) => answer(c, () => termDelete(c, c.req.param('taxonomy') ?? '', c.req.param('id') ?? ''), { write: true });
