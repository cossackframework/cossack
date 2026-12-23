import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { noteChange, noteRemove } from '#app/cms/manage';

export const PATCH = (c: Context) => answer(c, body => noteChange(c, c.req.param('id') ?? '', body), { write: true });

export const DELETE = (c: Context) => answer(c, () => noteRemove(c, c.req.param('id') ?? ''), { write: true });
