import { cmsWrite } from '#app/cms/content-api';
import { pluginGrant } from '#app/cms/manage';

export const POST = cmsWrite(({ c, params }) => pluginGrant(c, params.name));
