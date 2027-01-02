import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { siteGet, siteSetStatus } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => siteGet(c, params.id));

export const PATCH = cmsWrite(({ c, params, body }) => siteSetStatus(c, params.id, body.status));
