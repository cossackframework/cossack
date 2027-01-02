import { cmsWrite } from '#app/cms/content-api';
import { cachePurge } from '#app/cms/manage';

export const POST = cmsWrite(({ c, body }) => cachePurge(c, body));
