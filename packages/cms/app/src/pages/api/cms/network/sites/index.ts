import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { siteCreate, sitesList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => sitesList(c, c.req.query()));

export const POST = cmsWrite(({ c, body }) => siteCreate(c, body), { status: 201 });
