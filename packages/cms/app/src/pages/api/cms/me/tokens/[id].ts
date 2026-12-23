import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { tokenRevoke } from '#app/cms/manage';

export const DELETE = (c: Context) => answer(c, () => tokenRevoke(c, c.req.param('id') ?? ''), { write: true });
