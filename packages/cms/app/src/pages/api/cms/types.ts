import { cmsRead } from '#app/cms/content-api';
import { resourceTypes } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => resourceTypes(c));
