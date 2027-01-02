import { cmsRead } from '#app/cms/content-api';
import { menuLocationsList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => menuLocationsList(c));
