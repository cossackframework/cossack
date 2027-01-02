import { defineApi } from '@cossackframework/framework/api';
import { oauth, oauthProvider } from '#app/auth';

export const GET = defineApi({ handler: async ({ c }) => {
    const provider = c.req.param('provider') ?? '';
    if (!oauthProvider(provider)) return c.notFound();
    return oauth.redirect(provider)(c);
} });
