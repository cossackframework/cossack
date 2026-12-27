import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { commentsImport } from '#app/cms/manage';

export const POST = (c: Context) => answer(c, body => commentsImport(c, body), { write: true });
