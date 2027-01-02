import { cmsRead } from '#app/cms/content-api';
import { rolesList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => rolesList(c));
