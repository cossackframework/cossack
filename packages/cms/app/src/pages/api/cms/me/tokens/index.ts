import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { tokenCreate, tokensList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => tokensList(c));

export const POST = (c: Context) => answer(c, body => tokenCreate(c, body), { write: true, status: 201 });
