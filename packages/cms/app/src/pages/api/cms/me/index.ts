import { cmsRead } from '#app/cms/content-api';
import { whoami } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => whoami(c));
