import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { areasList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => areasList(c));
