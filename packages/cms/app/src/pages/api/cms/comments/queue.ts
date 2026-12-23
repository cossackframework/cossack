import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { commentsQueue } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => commentsQueue(c, c.req.query()));
