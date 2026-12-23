import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { rolesList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => rolesList(c));
