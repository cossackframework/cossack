import { CmsError } from '@cossackframework/cms';
import { apiHeaders, cmsRead } from '#app/cms/content-api';
import { entryBlock } from '#app/cms/manage';

export const GET = cmsRead(async ({ c, params }) => {
    const found = await entryBlock(c, params.collection, params.entry, params.block);
    if (!found) throw new CmsError('CMS_NOT_FOUND', 'Block not found.');
    apiHeaders(c);
    return found;
});
