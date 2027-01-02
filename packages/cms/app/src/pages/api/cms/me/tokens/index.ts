import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { tokenCreate, tokensList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => tokensList(c));

export const POST = cmsWrite(({ c, body }) => tokenCreate(c, body), { status: 201 });
