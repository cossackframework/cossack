import { cmsWrite } from '#app/cms/content-api';
import { commentDelete, commentModerate } from '#app/cms/manage';

export const PATCH = cmsWrite(({ c, params, body }) => commentModerate(c, params.id, body));

export const DELETE = cmsWrite(({ c, params }) => commentDelete(c, params.id));
