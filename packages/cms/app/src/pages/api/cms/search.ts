import { apiHeaders, cmsRead } from '#app/cms/content-api';
import { siteSearch } from '#app/cms/manage';

export const GET = cmsRead(async ({ c }) => {
    const found = await siteSearch(c, c.req.query());
    apiHeaders(c);
    return found;
});
