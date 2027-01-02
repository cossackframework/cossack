import { cmsWrite } from '#app/cms/content-api';
import { entryUnpublish } from '#app/cms/manage';

export const POST = cmsWrite(({ c, params, body }) => entryUnpublish(c, params.collection, params.entry, body));
