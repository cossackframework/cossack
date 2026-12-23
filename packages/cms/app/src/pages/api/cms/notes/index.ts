import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { notesAcross } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => notesAcross(c, c.req.query('status'), c.req.query('limit')));
