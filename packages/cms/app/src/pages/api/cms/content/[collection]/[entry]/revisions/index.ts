import { cmsRead } from '#app/cms/content-api';
import { entryRevisions } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => entryRevisions(c, params.collection, params.entry, c.req.query()));
