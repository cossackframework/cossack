import { cmsWrite } from '#app/cms/content-api';
import { menuLocationAssign } from '#app/cms/manage';

export const PATCH = cmsWrite(({ c, params, body }) => menuLocationAssign(c, params.location, body));
