import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { userDelete, userGet, userUpdate } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => userGet(c, params.id));

export const PATCH = cmsWrite(({ c, params, body }) => userUpdate(c, params.id, body));

export const DELETE = cmsWrite(({ c, params }) => userDelete(c, params.id));
