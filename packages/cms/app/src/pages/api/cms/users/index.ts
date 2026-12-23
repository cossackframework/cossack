import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { userCreate, usersList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => usersList(c, c.req.query()));

export const POST = (c: Context) => answer(c, body => userCreate(c, body), { write: true, status: 201 });
