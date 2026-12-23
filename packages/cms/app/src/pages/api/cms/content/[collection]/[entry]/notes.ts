import type { Context } from 'hono';
import { answer } from '#app/cms/content-api';
import { noteAdd, notesForEntry } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, () => notesForEntry(c, c.req.param('collection') ?? '', c.req.param('entry') ?? '', c.req.query('status')));

export const POST = (c: Context) => answer(c, body => noteAdd(c, c.req.param('collection') ?? '', c.req.param('entry') ?? '', body), { write: true, status: 201 });
