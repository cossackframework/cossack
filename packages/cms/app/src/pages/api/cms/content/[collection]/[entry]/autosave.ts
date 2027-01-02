import { isCmsError } from '@cossackframework/cms';
import { defineApi } from '@cossackframework/framework/api';
import { routeResource } from '#app/cms/content';
import { writeAllowed, writeBody } from '#app/cms/content-api';

/** This is not a server method, because its state update re-renders the page while someone types. */
export const POST = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const refused = writeAllowed(c);
    if (refused) return refused;
    const values = await writeBody(c);
    if (values instanceof Response) return values;
    const cms = c.get('cms');
    try {
        const { resource } = routeResource(cms, c.req.param('collection') ?? '');
        const at = await cms.autosaves.save(resource.id, c.req.param('entry') ?? '', c.get('principal'), values);
        return c.json({ at });
    } catch (error) {
        if (isCmsError(error)) return c.json({ error: error.message, code: error.code }, error.status as 400);
        throw error;
    }
} });
