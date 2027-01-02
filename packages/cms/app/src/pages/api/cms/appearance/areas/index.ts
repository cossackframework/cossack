import { cmsRead } from '#app/cms/content-api';
import { areasList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => areasList(c));
