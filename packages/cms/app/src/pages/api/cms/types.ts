import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { resourceTypes } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, async () => resourceTypes(c));
