import { cmsWrite } from '#app/cms/content-api';
import { tokenRevoke } from '#app/cms/manage';

export const DELETE = cmsWrite(({ c, params }) => tokenRevoke(c, params.id));
