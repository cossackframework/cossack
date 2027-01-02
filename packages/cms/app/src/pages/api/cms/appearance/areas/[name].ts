import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { areaRead, areaReset, areaUpdate } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => areaRead(c, params.name));

export const PUT = cmsWrite(({ c, params, body }) => areaUpdate(c, params.name, body));

export const DELETE = cmsWrite(({ c, params }) => areaReset(c, params.name));
