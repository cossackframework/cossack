import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { settingsRead, settingsUpdate } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => settingsRead(c, c.req.param('group') ?? ''));

export const PATCH = (c: Context) => answer(c, body => settingsUpdate(c, c.req.param('group') ?? '', body), { write: true });
