import { cmsWrite } from '#app/cms/content-api';
import { commentsImport } from '#app/cms/manage';

export const POST = cmsWrite(({ c, body }) => commentsImport(c, body), { maxBodyBytes: Infinity });
