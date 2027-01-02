import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { menuCreate, menusList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => menusList(c));

export const POST = cmsWrite(({ c, body }) => menuCreate(c, body), { status: 201 });
