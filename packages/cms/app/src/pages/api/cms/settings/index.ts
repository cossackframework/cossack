import { cmsRead, cmsWrite } from '#app/cms/content-api';
import { settingsApply, settingsRead } from '#app/cms/manage';

export const GET = cmsRead(({ c }) => settingsRead(c));

export const PUT = cmsWrite(({ c, body }) => settingsApply(c, body));
