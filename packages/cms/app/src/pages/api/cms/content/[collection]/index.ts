import { apiHeaders, cmsRead, cmsWrite } from '#app/cms/content-api';
import { entriesList, entryCreate } from '#app/cms/manage';

export const GET = cmsRead(async ({ c, params }) => {
    const page = await entriesList(c, params.collection, c.req.query());
    apiHeaders(c);
    return page;
});

export const POST = cmsWrite(({ c, params, body }) => entryCreate(c, params.collection, body), { status: 201 });
