import { cmsRead } from '#app/cms/content-api';
import { commentsQueue } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => commentsQueue(c, c.req.query()));
