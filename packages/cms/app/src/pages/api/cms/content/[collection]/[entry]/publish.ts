import { cmsWrite } from '#app/cms/content-api';
import { entryPublish } from '#app/cms/manage';

export const POST = cmsWrite(({ c, params, body }) => entryPublish(c, params.collection, params.entry, body));
