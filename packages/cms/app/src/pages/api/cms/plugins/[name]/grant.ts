import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { pluginGrant } from '#app/cms/manage';

export const POST = (c: Context) => answer(c, () => pluginGrant(c, c.req.param('name') ?? ''), { write: true });
