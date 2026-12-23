import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { cachePurge } from '#app/cms/manage';

export const POST = (c: Context) => answer(c, body => cachePurge(c, body), { write: true });
