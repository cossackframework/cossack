import { cmsWrite } from '#app/cms/content-api';
import { webhookDelete } from '#app/cms/manage';

export const DELETE = cmsWrite(({ c, params }) => webhookDelete(c, params.id));
