import { cmsRead } from '#app/cms/content-api';
import { pluginsList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => pluginsList(c));
