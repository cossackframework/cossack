import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { settingsRead, settingsUpdate } from '#app/cms/manage';

export const GET = cmsRead(({ c, params }) => settingsRead(c, params.group));

export const PATCH = cmsWrite(({ c, params, body }) => settingsUpdate(c, params.group, body));
