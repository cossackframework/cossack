import { cmsRead } from '#app/cms/content-api';
import { themesList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => themesList(c));
