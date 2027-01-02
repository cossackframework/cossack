import { cmsRead } from '#app/cms/content-api';
import { collectionsList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => collectionsList(c));
