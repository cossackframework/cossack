import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { menuDelete, menuRead, menuUpdate } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => menuRead(c, params.id));

export const PATCH = cmsWrite(({ c, params, body }) => menuUpdate(c, params.id, body));

export const DELETE = cmsWrite(({ c, params }) => menuDelete(c, params.id));
