import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { menuCreate, menusList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => menusList(c));

export const POST = (c: Context) => answer(c, body => menuCreate(c, body), { write: true, status: 201 });
