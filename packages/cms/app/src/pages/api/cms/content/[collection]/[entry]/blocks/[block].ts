import type { Context } from 'hono';
import { CmsError } from '@cossackframework/cms';
import { answer, apiHeaders } from '#app/cms/content-api';
import { entryBlock } from '#app/cms/manage';

export const GET = (c: Context) => answer(c, async () => {
    const found = await entryBlock(c, c.req.param('collection') ?? '', c.req.param('entry') ?? '', c.req.param('block') ?? '');
    if (!found) throw new CmsError('CMS_NOT_FOUND', 'Block not found.');
    apiHeaders(c);
    return found;
});
