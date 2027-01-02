import { cmsWrite } from '#app/cms/content-api';
import { themeActivate } from '#app/cms/manage';

export const POST = cmsWrite(({ c, params }) => themeActivate(c, params.name));
