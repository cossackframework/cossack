import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { webhookCreate, webhooksList } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => webhooksList(c));

export const POST = (c: Context) => answer(c, body => webhookCreate(c, body), { write: true, status: 201 });
