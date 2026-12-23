import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { pluginsList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => pluginsList(c));
