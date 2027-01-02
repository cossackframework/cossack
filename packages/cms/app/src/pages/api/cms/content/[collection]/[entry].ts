import { CmsError } from '@cossackframework/cms';
import { apiHeaders, cmsRead, cmsWrite } from '#app/cms/content-api';
import { entryDelete, entryRead, entryUpdate } from '#app/cms/manage';

export const GET = cmsRead(async ({ c, params }) => {
    const preview = c.req.query('preview');
    const view = await entryRead(c, params.collection, params.entry, { ...(preview ? { preview } : {}), html: c.req.query('format') === 'html' });
    if (!view) throw new CmsError('CMS_NOT_FOUND', 'Entry not found.');
    if (preview) c.header('cache-control', 'private, no-store'); else apiHeaders(c);
    return view;
});

export const PATCH = cmsWrite(({ c, params, body: { rev, ...fields } }) => {
    const expected = rev ?? c.req.header('if-match')?.replaceAll('"', '');
    if (expected === undefined || expected === '') return c.json({ error: 'Send the revision you read as rev, or in If-Match.', code: 'CMS_VALIDATION' }, 428);
    return entryUpdate(c, params.collection, params.entry, fields, expected);
});

export const DELETE = cmsWrite(({ c, params }) => {
    const expected = c.req.query('rev') ?? c.req.header('if-match')?.replaceAll('"', '');
    if (expected === undefined || expected === '') return c.json({ error: 'Send the revision you read as ?rev=, or in If-Match.', code: 'CMS_VALIDATION' }, 428);
    return entryDelete(c, params.collection, params.entry, expected);
});
