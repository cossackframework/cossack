import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { themeActivate } from '#app/cms/manage';

export const POST = (c: Context) => answer(c, () => themeActivate(c, c.req.param('name') ?? ''), { write: true });
