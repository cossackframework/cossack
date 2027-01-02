import { cmsRead } from '#app/cms/content-api';
import { taxonomiesList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => taxonomiesList(c));
