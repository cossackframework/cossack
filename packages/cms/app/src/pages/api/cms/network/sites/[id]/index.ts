import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { siteGet, siteSetStatus } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => siteGet(c, c.req.param('id') ?? ''));

export const PATCH = (c: Context) => answer(c, body => siteSetStatus(c, c.req.param('id') ?? '', body.status), { write: true });
