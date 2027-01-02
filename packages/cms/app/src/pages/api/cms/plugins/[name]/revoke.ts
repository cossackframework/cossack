import { cmsWrite } from '#app/cms/content-api';
import { pluginRevoke } from '#app/cms/manage';

export const POST = cmsWrite(({ c, params }) => pluginRevoke(c, params.name));
