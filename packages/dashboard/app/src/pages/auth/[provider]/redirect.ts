import type { Context } from 'hono';
import { oauth, oauthProvider } from '#app/auth';

export const GET = async (c: Context) => {
    const provider = c.req.param('provider') ?? '';
    if (!oauthProvider(provider)) return c.notFound();
    return oauth.redirect(provider)(c, async () => {});
};
