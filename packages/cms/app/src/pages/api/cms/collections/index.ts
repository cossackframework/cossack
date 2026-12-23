import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { collectionsList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, async () => collectionsList(c));
