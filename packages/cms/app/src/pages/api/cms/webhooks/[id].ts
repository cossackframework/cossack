import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { webhookDelete } from '#app/cms/manage';

export const DELETE = (c: Context) => answer(c, () => webhookDelete(c, c.req.param('id') ?? ''), { write: true });
