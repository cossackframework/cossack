import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { termCreate, termsList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => termsList(c, c.req.param('taxonomy') ?? '', c.req.query()));

export const POST = (c: Context) => answer(c, body => termCreate(c, c.req.param('taxonomy') ?? '', body), { write: true, status: 201 });
