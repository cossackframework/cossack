import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { noteAdd, notesForEntry } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => notesForEntry(c, params.collection, params.entry, c.req.query('status')));

export const POST = cmsWrite(({ c, params, body }) => noteAdd(c, params.collection, params.entry, body), { status: 201 });
