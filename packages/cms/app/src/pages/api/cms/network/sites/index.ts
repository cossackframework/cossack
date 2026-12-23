import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { siteCreate, sitesList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => sitesList(c, c.req.query()));

export const POST = (c: Context) => answer(c, body => siteCreate(c, body), { write: true, status: 201 });
