import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { userCreate, usersList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => usersList(c, c.req.query()));

export const POST = cmsWrite(({ c, body }) => userCreate(c, body), { status: 201 });
