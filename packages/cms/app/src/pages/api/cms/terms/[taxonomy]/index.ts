import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { termCreate, termsList } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => termsList(c, params.taxonomy, c.req.query()));

export const POST = cmsWrite(({ c, params, body }) => termCreate(c, params.taxonomy, body), { status: 201 });
