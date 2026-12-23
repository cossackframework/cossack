import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { redirectCreate, redirectsList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => redirectsList(c, c.req.query()));

export const POST = (c: Context) => answer(c, body => redirectCreate(c, body), { write: true, status: 201 });
