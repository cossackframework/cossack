import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { settingsApply, settingsRead } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => settingsRead(c));

export const PUT = (c: Context) => answer(c, body => settingsApply(c, body), { write: true });
