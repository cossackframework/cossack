import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { termDelete, termRead, termUpdate } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => termRead(c, params.taxonomy, params.id));

export const PATCH = cmsWrite(({ c, params, body }) => termUpdate(c, params.taxonomy, params.id, body));

export const DELETE = cmsWrite(({ c, params }) => termDelete(c, params.taxonomy, params.id));
