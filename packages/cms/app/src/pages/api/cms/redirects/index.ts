import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { redirectCreate, redirectsList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => redirectsList(c, c.req.query()));

export const POST = cmsWrite(({ c, body }) => redirectCreate(c, body), { status: 201 });
