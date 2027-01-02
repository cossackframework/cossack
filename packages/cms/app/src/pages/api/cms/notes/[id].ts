import { cmsWrite } from '#app/cms/content-api';
import { noteChange, noteRemove } from '#app/cms/manage';

export const PATCH = cmsWrite(({ c, params, body }) => noteChange(c, params.id, body));

export const DELETE = cmsWrite(({ c, params }) => noteRemove(c, params.id));
