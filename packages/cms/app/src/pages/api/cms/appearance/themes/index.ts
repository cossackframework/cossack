import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { themesList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => themesList(c));
