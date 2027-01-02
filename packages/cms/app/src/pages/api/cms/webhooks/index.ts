import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { webhookCreate, webhooksList } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => webhooksList(c));

export const POST = cmsWrite(({ c, body }) => webhookCreate(c, body), { status: 201 });
