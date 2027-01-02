import { defineApi } from '@cossackframework/framework/api';
import { handleOAuthUser, oauth, oauthProvider } from '#app/auth';

export const GET = defineApi({ timeoutMs: 60_000, handler: async ({ c }) => {
    const provider = c.req.param('provider') ?? '';
    if (!oauthProvider(provider)) return c.notFound();
    return oauth.callback(provider, {
        onUser: (user, tokens, context) => handleOAuthUser(provider, user, tokens, context),
    })(c);
} });
