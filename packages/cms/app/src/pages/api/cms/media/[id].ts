import { cmsWrite } from '#app/cms/content-api';
import { mediaUpdate } from '#app/cms/manage';

export const PATCH = cmsWrite(({ c, params, body }) => mediaUpdate(c, params.id, body));
