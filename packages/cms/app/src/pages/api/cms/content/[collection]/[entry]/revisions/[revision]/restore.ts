import { cmsWrite } from '#app/cms/content-api';
import { entryRestore } from '#app/cms/manage';

export const POST = cmsWrite(({ c, params, body }) => entryRestore(c, params.collection, params.entry, Number(params.revision), body.rev));
