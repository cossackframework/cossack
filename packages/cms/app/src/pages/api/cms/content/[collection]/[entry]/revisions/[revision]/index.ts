import { cmsRead } from '#app/cms/content-api';
import { entryRevision } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => entryRevision(c, params.collection, params.entry, Number(params.revision)));
