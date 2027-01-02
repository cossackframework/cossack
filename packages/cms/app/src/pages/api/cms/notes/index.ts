import { cmsRead } from '#app/cms/content-api';
import { notesAcross } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => notesAcross(c, c.req.query('status'), c.req.query('limit')));
